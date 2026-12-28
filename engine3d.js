// WebGL 3D-движок на Three.js с реальной спутниковой/тактической картой и честным масштабом 1:1
(function () {
  // Диапазоны тайлов EOX, сохранённых в репозитории: z → [x0, x1, y0, y1] (совпадают с tools/bake_eox_tiles.py)
  const LOCAL_TILE_RANGES = {
    4: [6, 12, 3, 8],
    5: [17, 21, 11, 14],
    6: [35, 43, 22, 29],
    7: [71, 84, 46, 56],
    8: [146, 163, 95, 110],
    9: [295, 317, 197, 216],
    10: [598, 627, 398, 430],
    11: [1210, 1235, 816, 852],
    12: [2433, 2459, 1641, 1700]
  };

  // Порядок слоёв карты на 3D-рельефе без мерцания. Слои разной детальности (mid → dynamic → israelPinned → detail)
  // строятся с разной сеткой, и на склонах грубая сетка местами выше точной: грубый слой проступал полосами и мерцал
  // при движении камеры. Каждый более грубый слой отодвигается от камеры на долю расстояния (масштаб view-space вектора:
  // экранная позиция не меняется, меняется только глубина), устаревший тайл — ещё на полшага дальше. Самый точный слой
  // остаётся на истинной глубине, поэтому границы, круги и метки над рельефом не уходят под карту.
  const TILE_PULL_STEP = 0.0025;
  const FLYER_CLEARANCE_KM = 0.15; // запас высоты БПЛА и крылатых над рельефом
  const FLYER_DIVE_KM = 2; // последние километры: снижение с обхода холмов прямо к цели
  // Районы целей в сценариях: координаты совпадают с подписью (раньше «Неватим» падал под Тель-Авивом)
  const SCENARIO_AIMS = {
    gushDan: ['Гуш-Дан', 32.05, 34.82, 0.14, 0.09],
    jerusalem: ['Иерусалим', 31.78, 35.21, 0.06, 0.05],
    nevatim: ['Неватим (Негев)', 31.208, 35.012, 0.06, 0.06],
    nevatimSouth: ['Неватим (Юг)', 31.208, 35.012, 0.06, 0.06]
  };
  const scenarioAim = (key) => {
    const [targetName, lat, lon, dLat, dLon] = SCENARIO_AIMS[key];
    return { targetName, targetLatLon: [lat + (Math.random() - 0.5) * dLat, lon + (Math.random() - 0.5) * dLon] };
  };
  // Осмотр с места (ЛКМ / 1 палец): камера стоит, крутится только взгляд. 1 — «тащу панораму» (как Street View),
  // −1 — как в шутере (мышь вправо — взгляд вправо)
  const CAMERA_LOOK_DRAG_SIGN = 1;
  // Авто-отъезд камеры при замедленном перехвате с гало Типа C: дистанция по текущему размеру гало и роя обломков
  // Звук против плотности воздуха: до fullAltKm — полный, дальше спад exp(−h/scaleKm); vacuumSilence: true — выше silentAltKm тишина
  const SOUND_AIR_CONFIG = { vacuumSilence: true, fullAltKm: 14, scaleKm: 30, fadeFromKm: 70, silentAltKm: 100, floor: 0.12 };
  const UAV_BUZZ_DIST = 1.4; // мотор БПЛА слышен до ~5,6 км
  const EXO_DOLLY_CONFIG = {
    fillFactor: 0.66, // доля половины меньшего угла обзора, которую занимает кадрируемое облако (остальное — тёмный космос)
    minDistKm: 6, // стартовая дистанция кинокадра (вспышка и первые обломки видны вблизи)
    maxDistKm: 220,
    pullBackLambda: 1.4, // 1/с реального времени: плавность отъезда (экспоненциальный фильтр)
    veilWeight: 1.3, // вуаль учитывается не дальше 1,3× текущей оболочки (видимая плотная часть, а не край 26-км дымки)
    impactHoldSimSec: 0.35, // первые секунды симуляции после удара — почти на месте, отъезд набирает ход плавно
    centerShift: 0.3, // сдвиг центра кадра по импульсу, доля текущего разлёта обломков
    growthFrac: 0.92, // сцена идёт, пока оболочка не прожила эту долю жизни (почти погасла); затем плавный выход
    sceneRealSec: 5.5, // длина сцены от удара до затухания по часам (цель 4–7 с): темп = жизнь оболочки / эта длина
    minTimeScale: 0.4, // темп в сцене не медленнее / не быстрее этих границ
    maxTimeScale: 1.6,
    preBrakeEnabled: false, // выключено: до кадра перехвата темп обычный, замедление только в самом кадре
    preBrakeRealSec: 0.6, // заатмосферный перехват: темп заранее плавно спадает к темпу кинокадра (остаток до входа / 0,6 с)
    preBrakeMinAltKm: 70, // только для встреч выше этой высоты (там, где гало Типа C)
    exitRampSec: 1.2, // после сцены темп плавно (по логарифму) возвращается к выбранному пользователем
    exitSec: 0.7 // реальные секунды торможения камеры и плавного возврата темпа к обычному
  };

  // Сценарий «Power»: реальный пуск «Шахаб-3» и реальный перехват «Хец-3», режиссура только камерой и темпом времени.
  // Высоты в км, время сцены — секунды симуляции (simDt), сглаживание камеры/темпа — по реальному dt (≤ 0,05 с)
  const POWER_SEQUENCE_CONFIG = {
    launchHoldSimSec: 4, // 1× на старте: установка, вал пыли, выход ракеты
    warpAscent: 16, // разгон подъёма до зоны «медузы»
    jellyfishStartAltKm: 30, // факел-«медуза» (Тип B) раскрывается с 22 км, читается с ~30 км
    jellyfishSlowFactor: 7, // темп во время раскрытия «медузы»
    separationLeadKm: 3, // за столько км до высоты отделения — приближение к корпусу
    separationSlowFactor: 0.5, // темп на отделении ступени (Тип A)
    separationHoldRealSec: 1.6, // крупный план после отделения, секунды по часам
    warpIntercept: 140, // разгон до перехвата
    interceptSlowFactor: 0.2, // справка: замедление удара ведёт штатный кинокадр (0,004–0,35×), далее авто-отъезд Типа C
    preInterceptMinScale: 1, // перед входом в кинокадр темп спадает до 1×, не ниже: дальше замедляет сам кинокадр
    minEventFrames: 12, // темп ≤ остаток_до_события / (0,05 с · кадры): событие не пролетит даже при 20 FPS
    launchDistKm: 0.3, // сбоку от установки, сразу за краем дымного вала: установка, вал и выход ракеты в кадре
    launchAimUpKm: 0.03, // точка взгляда чуть над установкой
    launchMaxElevRad: 0.38, // ракета не уходит выше ~22° над камерой: дальше камера отъезжает назад
    launchRiseKmPerKm: 0.12, // при отъезде камера поднимается на 0,12 км на каждый км отъезда
    ascentDistKm: 0.09,
    jellyfishDistKm: 16,
    separationDistKm: 0.035,
    joinStartSimSec: 6, // за столько секунд симуляции до встречи камера начинает переход в ракурс перехвата
    joinRealSec: 0.9, // темп на переходе ≤ остаток/0,9 с: поворот растянут по часам
    joinEndSimSec: 0.3, // к этому моменту переход завершён: кинокадр стартует ровно с того же кадра
    aimSpringOmega: 1.8, // 1/с: пружина поворота камеры между фазами
    cutSepUnits: 0.044, // расстояние между ракетами (в units) в момент склейки на смотровую точку в «Power»
    cruiseRealSec: 3, // реальные секунды обычного кадра полёта БЧ на ровном темпе
    finaleApproachSpeedup: 1, // темп сближения до удара — штатный, как в обычном замедленном перехвате
    cruiseDistKm: 0.08, // ракета видна весь подлёт; с этой же точки снимается перехват, затем только отъезд
    camLambda: 1.6, // 1/с: плавность дистанции/углов
    warpLambda: 2.5, // 1/с: плавность темпа
    safetyTimeoutSec: 300 // аварийный выход по часам
  };

  // Управление камерой: дефолты (пользовательские множители и инверсия сохраняются в localStorage[storageKey])
  const CAMERA_CONTROL_CONFIG = {
    storageKey: 'pvoCameraControls',
    lookSensitivity: 1.0, // 0.2–3: поворот взгляда ЛКМ / 1 пальцем
    moveSensitivity: 1.0, // 0.2–3: WASD/стрелки и сдвиг ПКМ/СКМ/Shift/2 пальца
    zoomSensitivity: 1.0, // 0.2–3: колесо / щипок / ±
    damping: 0.5, // 0 — почти мгновенно, без заноса; 1 — мягкая длинная инерция
    invertLookX: false,
    invertLookY: false,
    orbitDrag: false, // поворот ЛКМ: false — камера стоит на месте, true — ходит вокруг точки взгляда
    baseLookRadPerPx: 0.0011, // рад/px при FOV 48° (≈ угол обзора на высоту окна 768 px: сцена идёт за курсором)
    baseFovDeg: 48,
    lambdaFast: 30, // 1/с при damping 0
    lambdaSlow: 4.5, // 1/с при damping 1
    minAltKm: 0.015, // камера не ниже 15 м над рельефом
    maxAltKm: 2500, // потолок орбиты
    altRefMinKm: 0.01, // скорость движения считается от высоты над рельефом, в этих пределах
    altRefMaxKm: 1000,
    moveSpeedPerAlt: 2.3, // WASD: высот/с
    vertSpeedPerAlt: 1.3, // E / Q, C: высот/с
    panPerPxPerAlt: 0.0026, // сдвиг мышью: высот на пиксель
    wheelZoomPerPx: 0.00113, // зум: exp(px·k), 100 px (одна «ступенька» мыши) ≈ ×1.12
    shiftMultiplier: 3.5,
    slowMultiplier: 0.25, // Alt
    lookingMoveMultiplier: 0.45, // WASD / стрелки / E, Q, C, пока зажата ЛКМ или идёт поворот пальцем
    lookPitchLimitDeg: 86
  };

  // У EOX море на Z11+ почти чёрное (сырой Sentinel-2), а на Z10 и ниже — синее с рельефом дна: без поправки
  // при приближении и движении по воде темнеют квадраты. Шейдер выбрасывает тёмно-синие пиксели моря на Z11+,
  // и сквозь них видна синяя вода нижних зумов (подложка Z6 загружена всегда). Тёмная зелень суши не трогается.
  // Воздушная перспектива (слой «Дымка»): общие для всех тайлов карты значения, обновляются раз в кадр.
  // Модель экспоненциальной атмосферы: рэлеевское рассеяние (высота однородной атмосферы 8 км, синий
  // рассеивается сильнее красного) + аэрозольная дымка у земли (1,2 км). Оптическая толщина считается по
  // всему лучу от камеры до точки: у земли дымка густая, с высоты слабее, из космоса почти исчезает.
  // Все настройки солнца, воздуха, моря и края Земли — в одном месте. Солнце одно на всё: по нему
  // светятся рельеф, небо, дымка, облака и их тени, море, лимб, дым и сами ракеты
  const VISUAL_ATMOSPHERE_CONFIG = {
    sun: { westOfSouthDeg: 48, elevationDeg: 38.5, discDeg: 0.62, haloIntensity: 1.0 },
    haze: { baseDensity: 0.0147, heightFalloff: 1.5, startDistance: 3, fullDistance: 28, mieStrength: 0.55 },
    water: { waterFresnelStrength: 0.62, waterGlintIntensity: 0.55, waterOrbitalVeil: 0.22 },
    limb: { limbSunInfluence: 0.65 }
  };
  const SUN_DIRECTION = (() => {
    const az = (VISUAL_ATMOSPHERE_CONFIG.sun.westOfSouthDeg * Math.PI) / 180;
    const el = (VISUAL_ATMOSPHERE_CONFIG.sun.elevationDeg * Math.PI) / 180;
    return new THREE.Vector3(-Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  })();
  const glslNum = (v) => Number(v).toFixed(5);
  // Площадки ПВО (x, y, z, 1): слои карты лежат ступеньками до 20 м над рельефом и закрывали бы установку в натуральную
  // величину. Вокруг площадки глубина карты пересчитывается на уровень земли, на экране карта не сдвигается
  const PAD_SLOTS = { value: Array.from({ length: 6 }, () => new THREE.Vector4()) };
  const HAZE_UNIFORMS = {
    uHazeAgl: { value: 0 }, // высота камеры над рельефом под ней
    uHazeOn: { value: 1 },
    uHazeCamAltKm: { value: 50 },
    // Своя позиция камеры: встроенная cameraPosition в MeshBasicMaterial без envMap не передаётся (была бы 0,0,0)
    uHazeCamPos: { value: new THREE.Vector3() },
    uHazeInCloud: { value: 0 }, // камера внутри облака: лёгкий белый туман, сквозь него не видно дальних облаков и земли
    uHazeSunDir: { value: SUN_DIRECTION },
    uSeaNoise: { value: null }, // общий шум облаков, для ряби на море
    uSeaTime: { value: 0 },
    uDetail: { value: 0 } // микрорельеф земли вблизи (только сценарии с cfg.groundDetail)
  };
  // Цвет воздуха у горизонта: общий для неба, рельефа и облаков, чтобы даль сливалась с небом без силуэтов
  const HAZE_COLOR_GLSL = `
vec3 hazeAirColor(vec3 rd, vec3 sun) {
  float s = 0.5 + 0.5 * dot(rd.xz, sun.xz) / max(length(rd.xz) * length(sun.xz), 1e-5);
  // Вдали от солнца прохладный голубой (Рэлей), к солнцу — мягкий тёплый молочно-золотистый (Ми)
  vec3 c = mix(vec3(0.50, 0.67, 0.89), vec3(0.62, 0.76, 0.92), s * s);
  return mix(c, vec3(0.86, 0.87, 0.88), ${glslNum(VISUAL_ATMOSPHERE_CONFIG.haze.mieStrength)} * pow(s, 9.0));
}
// Ближний и средний план чистые: дымка набирает силу постепенно
float hazeNear(float dKm) { return smoothstep(${glslNum(VISUAL_ATMOSPHERE_CONFIG.haze.startDistance)}, ${glslNum(VISUAL_ATMOSPHERE_CONFIG.haze.fullDistance)}, dKm); }
// Предел видимости: у земли даль пропадает к ~75 км, с подъёмом камеры отодвигается к горизонту.
// Одинаков для рельефа, облаков и линий; elev — крутизна луча (с большой высоты тонет только пологая даль)
float hazeOrbit(float camKm) { return smoothstep(10.0, 55.0, camKm); }
// Горизонт изогнутой Земли над плоской картой: наклон (синус угла) вниз от горизонтали, где кончается видимая
// земля. У земли 0, с высотой растёт; карта, океан и облака растворяются по этой линии, на ней же стоит лимб
float hazeHorizon(float camKm) {
  float dist = min(1.6 * sqrt(12742.0 * camKm + camKm * camKm), 4300.0);
  return hazeOrbit(camKm) * camKm / sqrt(camKm * camKm + dist * dist);
}
// 0 за краем Земли, 1 внутри; elev — синус угла вниз
float hazeEdge(float camKm, float elev) {
  float e = hazeHorizon(camKm);
  return e < 1e-5 ? 1.0 : smoothstep(-0.0015, 0.0025, elev - e);
}
float hazeLimit(float d, float camKm, float elev) {
  float far = min(78.0 + 21.0 * camKm, max(78.0, sqrt(12742.0 * max(camKm, 0.0))));
  float near = max(0.24 * far, 1.6 * camKm);
  far = max(far, near * 1.5);
  float lowLim = smoothstep(near, far, d) * mix(1.0, 1.0 - smoothstep(0.05, 0.35, elev), smoothstep(10.0, 60.0, camKm));
  // С орбиты плотный воздух тонкий: земля ясная почти до самого края, в лимб уходит только узкая полоса у горизонта
  return mix(lowLim, 1.0 - smoothstep(0.004, 0.065, elev - hazeHorizon(camKm)), hazeOrbit(camKm));
}`;
  // Лимб Земли — светящаяся кромка атмосферы на границе с космосом. Все настройки здесь; на ходу их меняет
  // engine.setLimbConfig({ intensity: 1.2 })
  const REENTRY_VOLUME = 0.8;
  // Двигатель «Станнера»: длительности импульсов, с; доли наибольшей скорости; beta — вес на площадь с учётом формы, кг/м²
  // «Хец-2» в обычной игре: неконтактный взрыватель. Подрыв на случайной дальности из triggerM, осколки поражают цель не дальше
  // lethalM. Промах (_decideOutcome) проходит в 60–150 м, за этой границей, поэтому выбранный игроком КПД не меняется
  const ARROW2_FUSE = { triggerM: [12, 38], lethalM: 50 };
  const STUNNER_MOTOR = { boosterSec: 5, boostSec: 18, midSec: 5, terminalSec: 4, peak1: 0.88, gain2: 0.4, gain3: 0.4, beta: 22000 };
  // Настройки анимации отображаемой скорости только для «Хец-2» и «Хец-3» (опора на реальные характеристики + ISA):
  // - у земли разгон сдержан полной массой и плотным воздухом (groundAccelMul), с высотой и выгоранием топлива ускорение растёт;
  // - пока двигатель работает — скорость строго монотонно растёт;
  // - после выгорания: плавный спад тяги (burnoutTailoffSec), затем торможение в атмосфере по ρ(h)/(2·β)·v²; в космосе (>exoAltKm) скорость почти постоянна.
  const ARROW_SPEED_ANIM_CONFIG = {
    atmosphere: {
      rho0: 1.225,        // плотность воздуха у уровня моря (ISA), кг/м³
      scaleHeightKm: 7.6, // шкала высот атмосферы (ISA), км
      g0KmS2: 0.00981,    // ускорение свободного падения, км/с²
      exoAltKm: 90        // граница космоса (выше ~90 км аэродинамическое торможение ≈ 0)
    },
    'arrow-2': {
      startSpeedKmS: 0.035,     // ~126 км/ч при выходе из ТПК
      burnGain: 1.95,           // калибровка суммарного импульса: плавный выход на ~95% vMax к концу работы РДТТ
      groundAccelMul: 0.30,     // у земли темп прироста в ~3.3 раза ниже, чем в разреженной стратосфере
      altGainKm: 18,            // характерная высота выхода из плотных слоёв, км
      massProgPower: 1.40,      // рост ускорения по мере выгорания массы топлива (Циолковский)
      stage2AccelBoost: 1.28,   // плавная прибавка тяговооружённости после сброса 1-й ступени (~12 км)
      stage2RampSec: 1.4,       // время плавного перехода к ускорению 2-й ступени, с
      burnoutTailoffSec: 0.8,   // плавный спад тяги при выгорании РДТТ, с
      betaKgM2: 28000,          // баллистический коэффициент 2-й ступени-«иглы» (Ø 0.5 м, гиперзвук), кг/м²
      gravCoastMul: 0.22        // мягкий вклад гравитации при наборе по инерции в атмосфере
    },
    'arrow-3': {
      startSpeedKmS: 0.040,     // ~144 км/ч при выходе из ТПК
      burnGain: 2.25,           // калибровка суммарного импульса: плавный выход на ~95–99% vMax к выгоранию 2-й ступени
      groundAccelMul: 0.24,     // сдержанный старт через плотную нижнюю атмосферу
      altGainKm: 28,            // быстрый рост ускорения на 25–85 км
      massProgPower: 1.55,      // выраженный рост ускорения по мере выгорания 1-й и 2-й ступеней
      stage2AccelBoost: 1.38,   // прибавка тяговооружённости после сброса 1-й ступени (~28 км)
      stage2RampSec: 1.6,       // плавный переход на тягу 2-й ступени, с
      burnoutTailoffSec: 1.0,   // плавный спад тяги перед отделением 2-й ступени / KV, с
      betaKgM2: 34000,          // баллистический коэффициент верхней ступени / KV, кг/м²
      gravCoastMul: 0.03        // в космосе (>90 км) скорость почти не меняется
    }
  };
  window.ARROW_SPEED_ANIM_CONFIG = ARROW_SPEED_ANIM_CONFIG;
  const KV_FOLDED = 0.4; // размер боевого блока «Хец-3» под обтекателем, доля полного
  const LIMB_CONFIG = {
    thicknessKm: 36,         // высота, на которой синий слой слабеет в e раз
    lineKm: 9,               // толщина яркой светлой линии у самого горизонта
    fresnelPower: 6,         // резкость: чем больше, тем ближе свечение прижато к краю
    intensity: 1.0,          // общая яркость
    startAltKm: 10,          // ниже этой высоты камеры лимба нет, только дымка
    fullAltKm: 50,           // с этой высоты лимб в полную силу
    dayColor: [0.20, 0.50, 1.00],
    twilightColor: [1.00, 0.46, 0.14],
    nightColor: [0.02, 0.05, 0.13]
  };
  const HAZE_VERTEX_PARS = '\nvarying vec3 vHazeWorld;';
  const HAZE_VERTEX = '\nvHazeWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;';
  const HAZE_FRAGMENT_PARS = `
uniform float uHazeAgl;
uniform float uHazeOn;
uniform float uHazeCamAltKm;
uniform vec3 uHazeCamPos;
uniform vec3 uHazeSunDir;
uniform float uHazeInCloud;
uniform sampler2D uSeaNoise;
uniform float uSeaTime;
varying vec3 vHazeWorld;
float gSea = 0.0; // доля воды в пикселе, ставит шейдер тайла
uniform float uDetail;
float gdHash(vec2 p) { return fract(sin(dot(mod(p, 289.0), vec2(12.9898, 78.233))) * 43758.5453); }
float gdNoise(vec2 q) {
  vec2 i = floor(q), f = fract(q); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gdHash(i), gdHash(i + vec2(1.0, 0.0)), f.x), mix(gdHash(i + vec2(0.0, 1.0)), gdHash(i + vec2(1.0, 1.0)), f.x), f.y) - 0.5;
}
// Октава гаснет сама, когда её зерно мельче пикселя: ни ряби, ни переключения по высоте
float gdOct(vec2 q) { vec2 w = fwidth(q); return gdNoise(q) * (1.0 - smoothstep(0.35, 1.4, sqrt(w.x * w.y) + 0.025 * max(w.x, w.y))); }
${HAZE_COLOR_GLSL}
// Оптическая толщина слоя с высотой однородной атмосферы sh (км) на отрезке длиной d (км) между высотами h0 и h1
float hazeDepth(float d, float h0, float h1, float sh) {
  float dh = h1 - h0;
  if (abs(dh) < 0.05) return d * exp(-0.5 * (h0 + h1) / sh);
  return d * sh * (exp(-h0 / sh) - exp(-h1 / sh)) / dh;
}
// Доля воздуха на луче от камеры до точки: 0 — чистый вид, 1 — виден только воздух
float hazeAmount(vec3 ray, float groundKm, float dKm) {
  float camKm = max(uHazeCamAltKm, groundKm);
  // Воздух (Рэлей, 8 км) и аэрозоль у земли (Ми, 1,5 км): в долинах дымка гуще, чем на хребтах
  float tau = 0.0041 * hazeDepth(dKm, groundKm, camKm, 8.0) + ${glslNum(VISUAL_ATMOSPHERE_CONFIG.haze.baseDensity)} * hazeDepth(dKm, groundKm, camKm, ${glslNum(VISUAL_ATMOSPHERE_CONFIG.haze.heightFalloff)});
  tau *= 1.0 - 0.65 * hazeOrbit(uHazeCamAltKm);
  float lim = hazeLimit(dKm, uHazeCamAltKm, max(-ray.y, 0.0) * 4.0 / max(dKm, 1e-3));
  return (1.0 - exp(-tau) * (1.0 - lim)) * hazeNear(dKm);
}`;
  // Линии границ на рельефе растворяются в воздухе вместе с горами, иначе они обводили бы невидимый хребет
  function fadeLineInHaze(mat) {
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, HAZE_UNIFORMS);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>' + HAZE_VERTEX_PARS)
        .replace('#include <project_vertex>', '#include <project_vertex>' + HAZE_VERTEX);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>' + HAZE_FRAGMENT_PARS)
        .replace('#include <fog_fragment>', `#include <fog_fragment>
  gl_FragColor.a *= hazeEdge(uHazeCamAltKm, (uHazeCamPos.y - vHazeWorld.y) / max(distance(vHazeWorld, uHazeCamPos), 1e-4));
  // Линии лежат чуть выше земли: с уровня земли они висели бы в небе над горизонтом
  gl_FragColor.a *= mix(smoothstep(-0.0005, 0.002, (uHazeCamPos.y - vHazeWorld.y) / max(distance(vHazeWorld, uHazeCamPos), 1e-4)), 1.0, smoothstep(0.1, 0.6, uHazeCamAltKm));
  if (uHazeOn > 0.5) {
    vec3 hzRay = vHazeWorld - uHazeCamPos;
    gl_FragColor.a *= 1.0 - hazeAmount(hzRay, max(vHazeWorld.y, 0.0) * 2.7586, length(hzRay) * 4.0);
    gl_FragColor.a *= 1.0 - smoothstep(0.3, 0.8, uHazeInCloud * (1.0 - exp(-length(hzRay) * 1.6)));
  }`);
    };
    mat.customProgramCacheKey = () => 'line_haze';
    return mat;
  }
  // Граница читается на любом снимке: WebGL рисует линии только в 1 пиксель, поэтому та же линия кладётся ещё раз
  // со сдвигом в пикселях — тёмная обводка снизу, светлая сверху. У земли линия спокойнее, с высоты ярче
  const BORDER_PX = { value: new THREE.Vector2(2 / 1600, 2 / 900) };
  // Линия лежит на самой земле. Сетка карты вдали грубее рельефа и местами закрывала границу, отсюда были разрывы:
  // глубина линии чуть ближе к камере (доля расстояния), на экране линия при этом не сдвигается
  function pullBorderDepth(mat) {
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader) => {
      prev(shader);
      shader.vertexShader = shader.vertexShader.replace('#include <logdepthbuf_vertex>', `#include <logdepthbuf_vertex>
#if defined(USE_LOGDEPTHBUF) && defined(USE_LOGDEPTHBUF_EXT)
  vFragDepth = 1.0 + gl_Position.w * 0.985;
#endif`);
    };
    const key = mat.customProgramCacheKey();
    mat.customProgramCacheKey = () => key + '_border_pull';
    return mat;
  }
  function borderLineMat(color, opacity, dx, dy) {
    const mat = fadeLineInHaze(new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
    const haze = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader) => {
      haze(shader);
      shader.uniforms.uBorderPx = BORDER_PX;
      shader.uniforms.uBorderOff = { value: new THREE.Vector2(dx, dy) };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform vec2 uBorderPx, uBorderOff;')
        .replace('#include <project_vertex>', '#include <project_vertex>\ngl_Position.xy += uBorderOff * uBorderPx * gl_Position.w;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <fog_fragment>', '#include <fog_fragment>\n  gl_FragColor.a *= mix(0.45, 1.0, smoothstep(4.0, 60.0, uHazeCamAltKm));');
    };
    mat.customProgramCacheKey = () => 'line_border';
    return pullBorderDepth(mat);
  }
  // Каркас и оболочка купола у самого горизонта видны с ребра и сжимались в цветную мерцающую черту поперёк неба.
  // Гасим их у линии горизонта; с большой высоты купол виден целиком
  function fadeDomeAtHorizon(mat) {
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, HAZE_UNIFORMS);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>' + HAZE_VERTEX_PARS)
        .replace('#include <project_vertex>', '#include <project_vertex>' + HAZE_VERTEX);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>' + HAZE_FRAGMENT_PARS)
        .replace('#include <fog_fragment>', `#include <fog_fragment>
  vec3 hzRay = vHazeWorld - uHazeCamPos;
  float hzLen = max(length(hzRay), 1e-4);
  float hzFar = smoothstep(6.0, 20.0, hzLen) * (1.0 - smoothstep(60.0, 150.0, uHazeCamAltKm));
  gl_FragColor.a *= 1.0 - hzFar * (1.0 - smoothstep(0.03, 0.20, abs(hzRay.y) / hzLen));`);
    };
    mat.customProgramCacheKey = () => 'dome_haze';
    return mat;
  }
  // Море: отражение неба по Френелю, широкий блик солнца, рябь и голубая вуаль воздуха при взгляде с орбиты
  const SEA_FRAGMENT = `
  if (gSea > 0.01) {
    vec3 seaV = uHazeCamPos - vHazeWorld;
    float seaD = max(length(seaV), 1e-4);
    seaV /= seaD;
    // Рябь двух размеров: уклоны из разности соседних точек шума, в среднем ноль, вдали гаснут сами (мип-уровни)
    vec2 sp = vHazeWorld.xz;
    vec2 w1 = sp * 1.9 + uSeaTime * vec2(0.006, 0.004);
    float a0 = texture2D(uSeaNoise, w1).r;
    // Вдали отдельные волны не видны, а повтор рисунка был бы заметен: рябь переходит в ровный мягкий блик
    float ripple = exp(-seaD / 1.6);
    vec2 slope = ripple * vec2(a0 - texture2D(uSeaNoise, w1 + vec2(0.006, 0.0)).r, a0 - texture2D(uSeaNoise, w1 + vec2(0.0, 0.006)).r) * 0.55;
    float calm = texture2D(uSeaNoise, sp * 0.021 + 0.3).r; // пятна гладкой и взъерошенной воды
    vec3 seaN = normalize(vec3(slope.x, 1.0, slope.y));
    float nv = max(dot(seaN, seaV), 0.0);
    float fr = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
    vec3 refl = reflect(-seaV, seaN);
    vec3 skyC = mix(hazeAirColor(refl, uHazeSunDir) * 0.94, vec3(0.22, 0.47, 0.82), pow(clamp(refl.y, 0.0, 1.0), 0.45));
    vec3 sea = mix(gl_FragColor.rgb, skyC, fr * ${glslNum(VISUAL_ATMOSPHERE_CONFIG.water.waterFresnelStrength)});
    vec3 hv = normalize(seaV + uHazeSunDir);
    float hn = max(dot(hv, seaN), 1e-3);
    float t2 = (1.0 - hn * hn) / (hn * hn);
    float rough = mix(0.030, 0.062, calm);
    float glint = exp(-t2 / rough) * mix(1.15, 0.75, calm);
    sea += vec3(1.0, 0.89, 0.70) * glint * ${glslNum(VISUAL_ATMOSPHERE_CONFIG.water.waterGlintIntensity)} * (1.0 + (a0 - 0.45) * 0.7 * ripple);
    sea = mix(sea, vec3(0.17, 0.37, 0.64), ${glslNum(VISUAL_ATMOSPHERE_CONFIG.water.waterOrbitalVeil)} * smoothstep(15.0, 160.0, uHazeCamAltKm));
    gl_FragColor.rgb = mix(gl_FragColor.rgb, sea, gSea);
  }`;
  const HAZE_FRAGMENT = `
  if (uDetail > 0.0 && uHazeCamAltKm < 7.0) {
    vec2 gd = vHazeWorld.xz;
    float gdK = uDetail * (1.0 - smoothstep(1.5, 7.0, uHazeCamAltKm)) * (1.0 - gSea);
    float gdN = 0.30 * gdOct(gd * 83.0) + 0.26 * gdOct(gd * 27.0 + 7.3) + 0.18 * gdOct(gd * 8.0 + 3.1) + 0.09 * gdOct(gd * 2.3 + 11.7) + 0.05 * gdOct(gd * 0.7 + 5.9);
    float gdSt = smoothstep(0.22, 0.42, gdOct(gd * 140.0 + 2.2) + 0.5 * gdOct(gd * 47.0)); // камни
    gl_FragColor.rgb *= 1.0 + gdK * (gdN * 1.25 - gdSt * 0.2);
  }
  gl_FragColor.a *= hazeEdge(uHazeCamAltKm, (uHazeCamPos.y - vHazeWorld.y) / max(distance(vHazeWorld, uHazeCamPos), 1e-4));
  if (uHazeOn > 0.5) {
    vec3 hzRay = vHazeWorld - uHazeCamPos;
    float hzDistKm = length(hzRay) * 4.0;                    // 1 ед. сцены = 0,25 км
    float hzGroundKm = max(vHazeWorld.y, 0.0) * 2.7586;      // рельеф поднят в 1,45 раза
    // У земли на 45 км даль в дымке, к 75 км пропадает и рельеф, и силуэты гор. Конечный цвет —
    // ровно цвет неба за горой (hazeAirColor), поэтому виден воздух, а не закрашенный склон
    float hzMix = hazeAmount(hzRay, hzGroundKm, hzDistKm);
    vec3 hzAir = mix(vec3(0.52, 0.68, 0.90), hazeAirColor(hzRay, uHazeSunDir), smoothstep(0.0, 0.8, hzMix));
    float hzFog = uHazeInCloud * (1.0 - exp(-hzDistKm / 2.5));
    gl_FragColor.rgb = mix(mix(gl_FragColor.rgb, hzAir, hzMix), vec3(0.90, 0.92, 0.95), hzFog);
  }`;

  // Выравнивание швов мозаики EOX (Сирия, Ирак, Иордания, север Саудовской Аравии, Кувейт): в мозаике соседние
  // снимки разного дня стыкуются прямыми линиями с заметной разницей тона. tools/seam_correction.py находит эти
  // прямые швы и решает уравнение Пуассона: получается плавное поле поправки цвета (лог-RGB), которое гасит
  // скачок ровно на шве и сходит на нет вдали от него. Поле одно на все зумы, поэтому цвет не прыгает при смене
  // уровня детализации. Покрытие в глобальных пикселях Z7: x 19326–21276, y 12576–14176 (≈ 32–46° в. д., 23–37° с. ш.).
  const SEAM_RECT = { x0: 71 * 256 + 1150, y0: 46 * 256 + 800, w: 1950, h: 1600, z: 7, range: 0.6 };
  const SEAM_UNIFORMS = { uSeamTex: { value: null }, uBorderTex: { value: null }, uWaterTex: { value: null } };
  // Маска открытой воды (tools/water_mask.py): тёмная кайма мозаики у берегов и мусор снимков в море закрашиваются
  // ровным цветом моря. Покрытие в пикселях Z7: тайлы x 71–84, y 46–56
  const WATER_GLSL = `
            float seaMask = 0.0;
            #ifdef USE_MAP
            if (uWaterReady > 0.5) {
              vec2 wmUv = (uSeamTile.xy + vec2(vUv.x, 1.0 - vUv.y) * uSeamTile.z - vec2(${(71 * 256).toFixed(1)}, ${(46 * 256).toFixed(1)})) / vec2(${(14 * 256).toFixed(1)}, ${(11 * 256).toFixed(1)});
              if (wmUv.x > 0.0 && wmUv.x < 1.0 && wmUv.y > 0.0 && wmUv.y < 1.0) seaMask = texture2D(uWaterTex, wmUv).r;
            }
            #endif`;
  // Сезонный шов Голаны/Иордания — Сирия (зимняя зелень против летней бурой земли): поле с шагом Z9 точно по
  // линии стыка, tools/border_correction.py. Координаты — те же глобальные пиксели Z7
  const BORDER_RECT = { x0: 19526, y0: 13076, w: 360, h: 320, range: 0.7 };
  let seamTexRequested = false;
  function ensureSeamTexture() {
    if (seamTexRequested) return;
    seamTexRequested = true;
    new THREE.TextureLoader().load('tiles/eox-seam-correction.png', (tex) => {
      tex.flipY = false;
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
      SEAM_UNIFORMS.uSeamTex.value = tex;
    });
    new THREE.TextureLoader().load('tiles/eox-border-correction.png', (tex) => {
      tex.flipY = false;
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
      SEAM_UNIFORMS.uBorderTex.value = tex;
    });
    new THREE.TextureLoader().load('tiles/eox-water-mask.png?v=2', (tex) => {
      tex.flipY = false;
      tex.generateMipmaps = true; // без мипов берег по маске рябил вдали
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
      SEAM_UNIFORMS.uWaterTex.value = tex;
    });
  }
  const SEAM_FRAGMENT = `
          #ifdef USE_MAP
          if (uSeamReady > 0.5) {
            vec2 seamUv = (uSeamTile.xy + vec2(vUv.x, 1.0 - vUv.y) * uSeamTile.z - uSeamRect.xy) / uSeamRect.zw;
            if (seamUv.x > 0.0 && seamUv.x < 1.0 && seamUv.y > 0.0 && seamUv.y < 1.0) {
              vec3 seamC = (texture2D(uSeamTex, seamUv).rgb - 128.0 / 255.0) * (255.0 / 127.0 * ${SEAM_RECT.range.toFixed(2)});
              float seamLand = 1.0 - smoothstep(0.03, 0.08, diffuseColor.b - diffuseColor.r);
              vec3 seamFixed = (diffuseColor.rgb + 0.03) * exp(seamC) - 0.03;
              diffuseColor.rgb = mix(diffuseColor.rgb, clamp(seamFixed, 0.0, 1.0), seamLand);
            }
          }
          if (uBorderReady > 0.5) {
            vec2 brUv = (uSeamTile.xy + vec2(vUv.x, 1.0 - vUv.y) * uSeamTile.z - vec2(${BORDER_RECT.x0.toFixed(1)}, ${BORDER_RECT.y0.toFixed(1)})) / vec2(${BORDER_RECT.w.toFixed(1)}, ${BORDER_RECT.h.toFixed(1)});
            if (brUv.x > 0.0 && brUv.x < 1.0 && brUv.y > 0.0 && brUv.y < 1.0) {
              vec3 brC = (texture2D(uBorderTex, brUv).rgb - 128.0 / 255.0) * (255.0 / 127.0 * ${BORDER_RECT.range.toFixed(2)});
              // Потепление нужно только зелени; уже бурая земля (юг Ливана, поля, сёла) иначе розовела бы
              float brGreen = smoothstep(-0.03, 0.02, diffuseColor.g - diffuseColor.r);
              brC *= mix(1.0, mix(0.08, 1.0, brGreen), smoothstep(0.0, 0.05, brC.r - brC.g));
              float brLand = 1.0 - smoothstep(0.03, 0.08, diffuseColor.b - diffuseColor.r);
              vec3 brFixed = (diffuseColor.rgb + 0.03) * exp(brC) - 0.03;
              diffuseColor.rgb = mix(diffuseColor.rgb, clamp(brFixed, 0.0, 1.0), brLand);
            }
          }
          #endif`;

  // Сглаживание цвета мозаики по районам. Снимки EOX разных сезонов стыкуются по границам: Голаны и север
  // Иордании — сочная зимняя зелень, рядом Сирия — летний рыже-красный, Нефуд пересыщен оранжевым.
  // Зелень и оранжевый в этих районах приглушаются к общему тону, с мягким краем района (без новых ступенек).
  let HARM_UNIFORMS = null;
  function harmUniforms() {
    if (HARM_UNIFORMS) return HARM_UNIFORMS;
    const reg = (lat, lon, rLat, rLon) => {
      const c = window.latLonToXZ(lat, lon);
      const a = window.latLonToXZ(lat + rLat, lon + rLon);
      return new THREE.Vector4(c.x, c.z, Math.abs(a.x - c.x), Math.abs(a.z - c.z));
    };
    HARM_UNIFORMS = {
      uHarmLevant: { value: reg(33.0, 36.6, 2.4, 2.7) }, // Израиль, Голаны, Иордания, юг Сирии, Ливан
      uHarmGolan: { value: reg(32.95, 35.82, 0.55, 0.4) },
      uHarmNafud: { value: reg(27.4, 43.5, 4.6, 7.0) } // Нефуд и дуга Дехны
    };
    return HARM_UNIFORMS;
  }
  const HARM_FRAGMENT = `
          {
            vec2 hp = vHazeWorld.xz;
            float hLev = 1.0 - smoothstep(0.55, 1.0, length((hp - uHarmLevant.xy) / uHarmLevant.zw));
            float hGol = 1.0 - smoothstep(0.45, 1.0, length((hp - uHarmGolan.xy) / uHarmGolan.zw));
            float hNaf = 1.0 - smoothstep(0.55, 1.0, length((hp - uHarmNafud.xy) / uHarmNafud.zw));
            if (hLev + hGol + hNaf > 0.0) {
              vec3 c = diffuseColor.rgb;
              float lum = dot(c, vec3(0.30, 0.59, 0.11));
              float green = smoothstep(-0.005, 0.035, c.g - c.r) * step(c.b, c.g + 0.01);
              float orange = smoothstep(0.08, 0.22, c.r - c.b) * smoothstep(1.05, 1.35, c.r / max(c.g, 1e-3));
              float k = 1.0 - green * min(0.6, 0.30 * hLev + 0.18 * hGol) - orange * min(0.45, 0.22 * hLev + 0.40 * hNaf);
              c = vec3(lum) + (c - vec3(lum)) * k;
              // Остаток зелени на Голанах — в сторону оливково-бурого соседних плато, чуть светлее
              c = mix(c, c * vec3(1.10, 1.02, 0.94), green * hGol * 0.6);
              diffuseColor.rgb = c;
            }
          }`;

  // Свои у каждой плитки только эти; остальное (кроме текстур) общее
  const TILE_OWN_UNIFORMS = new Set(['diffuse', 'opacity', 'uvTransform', 'uv2Transform', 'reflectivity', 'refractionRatio', 'uTilePull', 'uSeamTile']);
  function setupTileShader(mat, seaMode, pullRank, tile, flat) {
    const seamOn = !!(seaMode && tile);
    if (seamOn) {
      ensureSeamTexture();
      const k = Math.pow(2, SEAM_RECT.z - tile.z) * 256;
      mat.__seamTile = { value: new THREE.Vector3(tile.x * k, tile.y * k, k) };
    }
    mat.__pull = { value: pullRank * TILE_PULL_STEP };
    mat.__pullBase = pullRank * TILE_PULL_STEP;
    mat.onBeforeCompile = (shader, renderer) => {
      if (renderer.shaderWarm) renderer.shaderWarm.share(mat, TILE_OWN_UNIFORMS); // дымка, вода и районы одни на все плитки
      shader.uniforms.uTilePull = mat.__pull;
      shader.uniforms.uPads = PAD_SLOTS;
      Object.assign(shader.uniforms, HAZE_UNIFORMS);
      if (seaMode) {
        const hu = harmUniforms();
        shader.uniforms.uHarmLevant = hu.uHarmLevant;
        shader.uniforms.uHarmGolan = hu.uHarmGolan;
        shader.uniforms.uHarmNafud = hu.uHarmNafud;
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform vec4 uHarmLevant;\nuniform vec4 uHarmGolan;\nuniform vec4 uHarmNafud;')
          .replace('#include <alphamap_fragment>', HARM_FRAGMENT + '\n#include <alphamap_fragment>');
      }
      if (seamOn) {
        shader.uniforms.uSeamTex = SEAM_UNIFORMS.uSeamTex;
        shader.uniforms.uSeamTile = mat.__seamTile;
        shader.uniforms.uBorderTex = SEAM_UNIFORMS.uBorderTex;
        shader.uniforms.uBorderReady = { get value() { return SEAM_UNIFORMS.uBorderTex.value ? 1 : 0; } };
        shader.uniforms.uSeamRect = { value: new THREE.Vector4(SEAM_RECT.x0, SEAM_RECT.y0, SEAM_RECT.w, SEAM_RECT.h) };
        shader.uniforms.uSeamReady = { get value() { return SEAM_UNIFORMS.uSeamTex.value ? 1 : 0; } };
        shader.uniforms.uWaterTex = SEAM_UNIFORMS.uWaterTex;
        shader.uniforms.uWaterReady = { get value() { return SEAM_UNIFORMS.uWaterTex.value ? 1 : 0; } };
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform sampler2D uSeamTex;\nuniform vec3 uSeamTile;\nuniform vec4 uSeamRect;\nuniform float uSeamReady;\nuniform sampler2D uBorderTex;\nuniform float uBorderReady;\nuniform sampler2D uWaterTex;\nuniform float uWaterReady;')
          .replace('#include <map_fragment>', '#include <map_fragment>' + SEAM_FRAGMENT);
      }
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTilePull;' + HAZE_VERTEX_PARS)
        .replace(
          '#include <project_vertex>',
          '#include <project_vertex>' + HAZE_VERTEX + '\nmvPosition.xyz *= (1.0 - uTilePull);\ngl_Position = projectionMatrix * mvPosition;'
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>' + HAZE_FRAGMENT_PARS)
        .replace('#include <fog_fragment>', '#include <fog_fragment>' + (seaMode === 'tint' ? SEA_FRAGMENT : '') + HAZE_FRAGMENT);
      // Огромная плоская плитка проходит под камерой за спину. Там, где её отсекает плоскость камеры, у строки пикселей
      // на горизонте глубина выходила почти нулевой: море «в метре от глаз» рисовалось без дымки светлой линией поверх неба.
      // Точка плоскости y = 0 не может быть ближе доли высоты камеры, такие пиксели ложные
      // а у плиток с рельефом порог считается от высоты камеры над землёй: их ложная строка резала горы и дым
      shader.fragmentShader = shader.fragmentShader.replace('#include <logdepthbuf_fragment>',
        'if (1.0 / gl_FragCoord.w < ' + (flat ? '0.3 * uHazeCamPos.y' : '0.15 * uHazeAgl') + `) discard;
#include <logdepthbuf_fragment>
#if defined(USE_LOGDEPTHBUF) && defined(USE_LOGDEPTHBUF_EXT)
  for (int i = 0; i < 6; i++) {
    vec4 pd = uPads[i];
    float up = vHazeWorld.y - pd.y;
    if (pd.w < 0.5 || up < -0.0001 || up > 0.012) continue;
    float near = 1.0 - smoothstep(0.04, 0.07, distance(vHazeWorld.xz, pd.xz));
    if (near <= 0.0) continue;
    float toY = pd.y - 0.00012 + up * 0.012;
    float k = clamp((uHazeCamPos.y - toY) / max(uHazeCamPos.y - vHazeWorld.y, 1e-6), 1.0, 60.0);
    gl_FragDepthEXT = log2(1.0 + (vFragDepth - 1.0) * mix(1.0, k, near)) * logDepthBufFC * 0.5;
    break;
  }
#endif`);
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec4 uPads[6];');
      if (seaMode) {
        // Мозаика Sentinel-2 в лесах и городах очень тёмная: мягко поднимаем только тени суши (вода и светлые пески не меняются)
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <alphamap_fragment>',
          `#include <alphamap_fragment>
          {
            float liftLum = dot(diffuseColor.rgb, vec3(0.30, 0.59, 0.11));
            float liftLand = 1.0 - smoothstep(0.02, 0.06, diffuseColor.b - diffuseColor.r);
            float liftK = liftLand * (1.0 - smoothstep(0.22, 0.50, liftLum));
            vec3 lifted = pow(max(diffuseColor.rgb, vec3(0.0)), vec3(0.80)) * 1.04;
            lifted = mix(vec3(dot(lifted, vec3(0.30, 0.59, 0.11))), lifted, 0.94);
            diffuseColor.rgb = mix(diffuseColor.rgb, lifted, liftK);
          }`
        );
      }
      if (seaMode === 'cut') {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          {
            // Мягкий переход: тёмная вода плавно становится прозрачной (без рваных краёв у берега)
            float seaMx = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
            float seaHue = clamp((diffuseColor.b - diffuseColor.r) * 60.0 + 0.3, 0.0, 1.0);
            float seaBlue = smoothstep(0.06, 0.12, diffuseColor.b - diffuseColor.r) * smoothstep(0.02, 0.06, diffuseColor.b - diffuseColor.g);
            // Почти чёрное — вода, только если не зеленит: тени на суше (0,3,0) вырезали в тайле дырку,
            // и сквозь неё острым светлым клином торчал слой карты под ним
            float seaBlack = smoothstep(0.07, 0.04, seaMx) * smoothstep(-0.009, 0.0, diffuseColor.b - diffuseColor.g);
            float seaK = max(max(smoothstep(0.20, 0.12, seaMx) * seaHue, seaBlack), seaBlue);
            ${seamOn ? WATER_GLSL + '\n            seaK = max(seaK, seaMask);' : ''}
            if (seaK > 0.985) discard;
            diffuseColor.a *= 1.0 - seaK;
          }`
        );
      } else if (seaMode === 'tint') {
        // Вода на Z≤10: тёмные заливы (Эйлат) и все оттенки синего (шельф, швы сцен) приводятся к одному цвету моря
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          {
            float seaMx = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
            float seaHue = clamp((diffuseColor.b - diffuseColor.r) * 60.0 + 0.3, 0.0, 1.0);
            // Синяя вода всех оттенков (шельф у берегов, швы сцен в море) приводится к одному цвету
            float seaBlue = smoothstep(0.06, 0.12, diffuseColor.b - diffuseColor.r) * smoothstep(0.02, 0.06, diffuseColor.b - diffuseColor.g);
            float seaK = max(max(smoothstep(0.20, 0.12, seaMx) * seaHue, smoothstep(0.07, 0.04, seaMx)), seaBlue);
            float seaLum = dot(diffuseColor.rgb, vec3(0.333));
            ${seamOn ? WATER_GLSL + '\n            seaK = max(seaK, seaMask);\n            seaLum = mix(seaLum, 0.16, seaMask);' : ''}
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.082, 0.149, 0.267) + vec3(seaLum - 0.16) * 0.12, seaK);
            gSea = seaK;
          }`
        );
      }
    };
    mat.customProgramCacheKey = () => 'tile_' + (seaMode || 'none') + (seamOn ? '_seam' : '') + (flat ? '_flat' : '');
  }

  // Сдвиг вниз активного самого грубого слоя рельефа (ед. сцены): mid на 12 м; динамический, детальный и z12 — на 0
  const MID_TILE_SINK = -0.003;
  const DYN_TILE_SINK = 0; // динамический не опускаем: под ним лежит служебный слой рельефа (−6.5), он бы проступил серой дымкой
  // Тайлы неподвижны: матрица считается только при смене высоты слоя, а не у тысячи тайлов каждый кадр
  function setTileY(mesh, y) {
    if (mesh.position.y === y) return;
    mesh.position.y = y;
    mesh.updateMatrix();
  }
  // Невидимые заготовки эффектов не пересчитывают свои матрицы, пока их не покажут
  // rest — раз в столько кадров скрытое всё же пересчитывается (там, где по нему что-то считают)
  function skipHiddenMatrices(obj, rest = Infinity) {
    const base = obj.updateMatrixWorld;
    obj.updateMatrixWorld = function (force) {
      if (this.visible || force || !(this.__idle = ((this.__idle || 0) + 1) % rest)) base.call(this, force); // явный пересчёт (пуск из скрытой батареи) идёт всегда
    };
  }
  function setTileRetired(mesh, retired) {
    const mat = mesh && mesh.material;
    if (mat && mat.__pull) mat.__pull.value = mat.__pullBase - (retired ? TILE_PULL_STEP * 0.5 : 0);
  }

  const MAP_STYLES = {
    satellite: {
      // EOxCloudless (Sentinel-2 cloudless 2024) от EOX: одна мозаика на всех зумах, 10 м/пикс., CC BY-NC-SA 4.0
      // (в мозаике 2025 у Беэр-Шевы летний снимок стыкуется с зимним — заметный шов, поэтому 2024).
      // Z4–Z12 по Израилю и региону лежат на самом сайте (tiles/, tools/bake_eox_tiles.py): мгновенно и без лимитов EOX;
      // остальное (Z13–Z14 вблизи и дальние края) — напрямую с tiles.maps.eox.at
      baseUrl: (z, x, y) => {
        const r = LOCAL_TILE_RANGES[z];
        if (r && x >= r[0] && x <= r[1] && y >= r[2] && y <= r[3]) {
          return `tiles/eox-s2cloudless-2024/${z}/${y}/${x}.jpg`;
        }
        return `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/GoogleMapsCompatible/${z}/${y}/${x}.jpg`;
      },
      // Выше Z14 сервер EOX лишь растягивает 10-метровый снимок: запрашивать такие тайлы бессмысленно и медленно
      maxZoom: 14,
      labelsUrl: (z, x, y) => {
        const host = ((x + y) & 1) === 0 ? 'server.arcgisonline.com' : 'services.arcgisonline.com';
        return `https://${host}/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/${z}/${y}/${x}`;
      }
    },
    tactical: {
      baseUrl: (z, x, y) => {
        const host = ((x + y) & 1) === 0 ? 'server.arcgisonline.com' : 'services.arcgisonline.com';
        return `https://${host}/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${y}/${x}`;
      },
      labelsUrl: (z, x, y) => {
        const host = ((x + y) & 1) === 0 ? 'server.arcgisonline.com' : 'services.arcgisonline.com';
        return `https://${host}/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/${z}/${y}/${x}`;
      }
    }
  };

  // ── Вакуумное газовое гало: два разных эффекта ──
  // Тип A (VACUUM_HALO_VFX_CONFIG) — разделение ступеней: мягкий рваный газовый диск поперёк оси (80–220 м) и короткая белая искра, без струй и хвоста.
  //   Стоит в мировой точке стыка, один раз на событие. Где: «Гадр», «Шахаб-3», «Хец-3» (2-я ступень, ~90 км), «Хец-2» — если выше 30 км.
  //   Не бывает: 1-я ступень «Хец-3», «Тамир», «Станнер», РСЗО, БПЛА, крылатые, падающие ступени, вход в атмосферу, перехват, падение.
  // Тип B (LIQUID_PLUME_VFX_CONFIG) — факел-«медуза» за соплом «Гадр» и «Шахаб-3», только пока работает двигатель.
  // Чисто визуальный эффект: не влияет на физику, траектории и момент отделения ступеней.
  // Радиусы в км (переводятся через KM_TO_UNITS), время в секундах СИМУЛЯЦИИ (simDt).
  const VACUUM_HALO_VFX_CONFIG = {
    initialRadius: 0.015, // км: 15 м в момент расстыковки (пирокольцо, сброс газа)
    maxRadius: 0.16, // км: 160 м на 80 км; факел-«медуза» там 4 км в длину и 2,2 км в радиусе
    highAltMaxRadius: 0.22, // км: верхний предел, только выше highAltKm
    highAltKm: 100, // 80–100 км: плавный добор до highAltMaxRadius
    transitionRadiusMul: 0.4, // в слое 30–60 км: ~0,06 км, едва заметно
    lifetimeSec: 2.4, // с: короткий выброс
    expansionSharpness: 4.5, // крутизна кривой «быстро расширилось → замедлилось»
    noiseScale: 2.1, // масштаб клочьев и волокон газа
    sunGlowStrength: 0.85,      // сила тёплой стороны к Солнцу
    brightness: 1.0,            // единый множитель яркости гало
    dayOpacity: 0.22,           // прозрачность под дневным небом (деликатная дымка)
    nightOpacity: 0.62,         // прозрачность на тёмном фоне (сумерки, ночь, орбита)
    transitionOpacityMul: 0.3, // в переходном слое очень бледно
    fadeCurve: 1.25,            // степень затухания alpha: (1 − t)^fadeCurve
    thinning: 2.5, // разрежение по мере роста: плотность × 1 / (1 + thinning · t²)
    fadeInSec: 0.06, // с: мягкое появление
    minAltKm: 30,               // ниже — гало не спавнится
    transitionAltKm: 60,        // 30–60 км: компактный мягкий вариант (smoothstep)
    fullAltKm: 80,              // выше — полный размер
    coreFlashDurationSec: 0.2, // с: короткая точечная искра в центре
    coreRadius: 0.012, // км: физический радиус искры
    driftKm: 0.02, // км: лёгкий дрейф вперёд по оси на старте
    driftTauSec: 0.5,           // с: постоянная затухания дрейфа
    steps: [32, 16], // шагов луча сквозь газ: ПК, телефон
    renderOrder: 20,            // после облаков (14), атмосферы (−9.5) и карты
    poolSize: 12
  };

  // ── Тип C (EXO_INTERCEPT_HALO_CONFIG): газовое гало высотного/космического перехвата. Чисто визуальный эффект,
  // свой пул (не VACUUM_HALO, не _spawnParticle). Радиусы в км (× KM_TO_UNITS), время — секунды симуляции (simDt).
  // Таблица по высоте: значения в опорных точках alt, между ними плавно (smoothstep). Ниже 28 км гало нет.
  const EXO_INTERCEPT_HALO_CONFIG = {
    poolSize: 8, // событий одновременно; при переполнении берётся самое старое
    minAltKm: 28,
    // Радиусы (км) по высоте перехвата: «Хец-2» 30–60 км — воздух тормозит облако (оболочка 1–2 км, вуаль 2–4 км, 3–5 с);
    // «Хец-3» 80–160 км — вакуум (оболочка 6,5–12 км, вуаль ~2,2× — 14–26 км, 6–8 с, бледная вуаль до ~11 с)
    alt: [28, 40, 55, 70, 85, 110, 160],
    shellMaxKm: [0.6, 1.4, 2.2, 4.2, 7.0, 9.5, 12],
    shellLifeSec: [2.5, 3.5, 4.2, 5.2, 6.2, 7.0, 8.0],
    veilMaxKm: [1.2, 3.0, 4.5, 9.0, 15, 21, 26],
    veilLifeSec: [3.0, 4.2, 5.0, 6.6, 8.2, 9.8, 11.5],
    strength: [0.35, 0.6, 0.72, 0.85, 0.95, 1.0, 1.0], // общая видимость по высоте
    // Старые клубы дыма и оранжевый шар в _spawnExplosionFX гаснут с высотой: 1 → 0 между этими высотами
    oldFxFadeKm: [28, 80],
    shell: { initialRadiusKm: 0.05, peakOpacity: 0.5, expandPow: 2.2, thinning: 1.4, mist: 0.46 },
    veil: { initialRadiusKm: 0.12, peakOpacity: 0.2, expandPow: 1.8, thinning: 1.4, mist: 0, stretchMax: 1.22 },
    // Потолок вклада слоя (аддитив): даже где оболочка и вуаль наложились, фон под ними не выжигается в плоское белое
    alphaCap: { shell: 0.42, veil: 0.18 },
    // Приглушение над яркой дневной Землёй/облаками (луч упирается в освещённую сторону) и над светящимся лимбом
    // (луч проходит в атмосфере 0–limbKm над поверхностью); нижняя полусфера газа, обращённая к Земле, — ещё на underMul
    overLitMul: 0.5,
    limbMul: 0.55,
    limbKm: 110,
    underMul: 0.8,
    coreFlash: { peakSec: 0.08, fadeSec: 0.55, radiusKm: 0.5, radiusHighKm: 1.6 }, // R: «Хец-2» ~0,5 км, «Хец-3» до 1,6 км
    // Кинетический удар «Хец-3»: маленькая бело-голубая вспышка, всегда много меньше облака
    vacuum: { expandPow: 1.45, coreFadeSec: 0.16, coreMinKm: 0.012, coreShellFrac: 0.07, coreMaxKm: 0.35 },
    // «Хец-2» (осколочно-фугасная БЧ в разреженном воздухе) — не вакуумное гало «Хец-3»: компактное рваное облако,
    // растёт из ядра всё время жизни с торможением и сносится по импульсу; осколки летят пучками
    arrow2: {
      shellMaxKm: 1.7, shellLifeSec: 4.2, veilMaxKm: 3.4, veilLifeSec: 4.8, initFrac: 0.09, expandPow: 1.7,
      coreKm: 0.14, coreFadeSec: 0.3, rag: 0.85, driftKm: 0.5, driftTauSec: 2.0,
      debrisKmS: [0.5, 1.3], debrisLifeSec: [2.2, 4.2], bundles: 0, trails: 48, trailSec: 0.2
    },
    debris: {
      count: 100, // на одно событие; с 28 км (у «Хец-2» тоже)
      fromAltKm: [28, 34],
      // Скорость с торможением (dragSec): дальность ≈ v·dragSec — «Хец-2» 0,5–1,5 км, «Хец-3» 4–7 км
      speedKmS: [0.2, 0.6], // до 60 км
      speedHighKmS: [1.6, 2.8], // от 100 км
      dragSec: 2.5,
      lifeSec: [3, 4.5], // до 60 км; от 100 км — lifeHighSec
      lifeHighSec: [5, 8],
      coneShare: 0.55, // доля обломков, летящих конусом по суммарному импульсу
      sizeKm: 0.06,
      sizeMul: [0.5, 1.8], // разброс размера (мелких больше: 0.5 + 1.3·r²)
      peakMul: [0.6, 1.4], // разброс пиковой яркости
      coldShare: 0.3, // доля «холодных» обломков: бледно-серебристые, без янтарного каления
      coneSpeedMul: 1.25, // обломки конусом по импульсу летят быстрее, остальные — на 15% медленнее
      minPx: 2.0 // раскалённый обломок — точечный источник: не тоньше 2 px и не гаснет из-за субпиксельного размера
    },
    dayOpacityMul: 0.5, // над яркой дневной Землёй / низкая камера (аддитивный газ приглушается)
    brightnessScale: 1.0, // общая подстройка яркости
    sunGlowStrength: 1, // доля деликатного опалового отлива со стороны Солнца (×0.15 в шейдере)
    renderOrder: 21,
    // Обычная игра (не фильмы Power и не трейлер): «Хец-2» и «Хец-3» рисуют один и тот же газовый ореол и осколки
    game: {
      minAltKm: 25,
      // «Хец-2»: компактнее, фронт тормозит быстрее; «Хец-3»: радиус по таблице высот, расширяется свободнее
      // Радиусы в 3,5 раза меньше прежних (было 1,5 км и таблица высот, с вуалью ×1,55)
      arrow2: { radiusKm: 0.66, lifeSec: 4.2 },
      arrow3: { radiusMul: 0.443, lifeSec: 5.4 },
      popSec: 0.8, popPow: 1.2, popShare: 0.68, // за 0,8 с фронт из точки проходит основную часть пути
      creep: 6, // дальше — медленный рост по логарифму: скорость падает, но до конца жизни не ноль
      frameFill: 0.8, // доля половины кадра, которую ореол занимает к концу жизни
      dollyK: 4.6, // отъезд опережает рост фронта: на экране ореол только растёт, после толчка камера отходит ещё на ~3%
      peakAlpha: 0.3, centerAlpha: 0.03, // полая оболочка: светится только мягкий фронт
      sparks: [16, 23], fragments: [8, 12], targetMass: 2 // масса БЧ цели к массе боевого блока — для общего импульса
    }
  };

  // ── Атмосферный перехват (ATMOSPHERIC_INTERCEPT_VFX_CONFIG): вспышка, клуб дыма, дымные «усы», обломки, рябь сжатия.
  // Один эффект на один перехват: ниже exoAltKm рисуется он, выше — гало Типа C (у «Хец-3» Тип C с 28 км, как раньше).
  // Чисто визуальный. Размеры в км (× KM_TO_UNITS), время — секунды симуляции (simDt).
  // Таблицы профиля (R, жизнь, плотность…) заданы в опорных высотах altKm, между ними линейно; пары [от, до] — случайный разброс
  const ATMOSPHERIC_INTERCEPT_VFX_CONFIG = {
    exoAltKm: 70, // «Хец-2» и «Праща Давида»: с этой высоты вместо дыма — гало Типа C
    poolSize: 220, // событий одновременно (облако живёт 1–2 минуты); каждое несёт свои 16 лент и 48 точек
    poolSizeMobile: 48,
    retireSec: 3, // мест остаётся мало — самые старые клубы заранее плавно тают за это время (симуляции), а не пропадают рывком
    maxStreaks: 16, // 14 «усов» + до 2 стыков с дымом ещё работающих двигателей
    maxPoints: 48, // искры на концах «усов», тёмные обломки, искры топлива
    steps: [40, 18], // шагов луча сквозь клуб: ПК, телефон (вдали меньше)
    coreFlash: { peakSec: 0.017, minPx: 5, dayMul: 0.8, nightMul: 1.2, dayHalo: 0.45, nightHalo: 0.75 }, // minPx — издалека вспышка остаётся точкой
    cloud: {
      burstTauSec: 0.03, // взрыв раскрывает клуб за ~0,1 с, дальше он почти стоит и медленно расходится до rEndKm
      blastFrac: 0.3, // докуда клуб выбрасывает сразу: доля пути от rStartKm до rEndKm
      startFrac: 0.22, // радиус в миг подрыва, доля rStartKm
      sigma: 17, // оптическая плотность свежего клуба
      fadeFrom: 0.3, // доля жизни, с которой клуб плавно тает до нуля
      glowSec: 0.2, // янтарная подсветка изнутри: спад в e раз (заметна ~0,35 с, дальше слабый отсвет)
      gameGrow: 0.35, gameGrowSec: 20, gameShear: 0.15, // обычная игра: взрыв раскрыл клуб сразу, дальше его ширит только перемешивание с воздухом — около +35% радиуса за минуту и небольшая вытяжка по ветру
      sootLifeSec: 16 // копоть перемешивается с белым дымом
    },
    streak: { gravityMul: 2, dragPerSec: [8, 32], sag: 0.32, bend: 0.2, impulseBias: 0.4, minPx: 1.1 }, // торможение: [разреженный воздух, у земли] — 90% пути за ~0,1 с; sag — провисание следа, bend — изгиб вбок, доли длины. streakKm считается от центра: «усы» лишь немного выходят за клуб
    debris: { sizeKm: [0.0008, 0.0024], gravityMul: 2.2, minPx: 1.6 },
    shock: { fadeAltKm: [10, 15], alpha: 0.075 },
    renderOrder: 23.2,
    classes: {
      'iron-dome': { // боевая часть с подрывом: самый плотный клуб, копоть, много «усов» с загибом вниз
        altKm: [0.5, 6, 12],
        rStartKm: [0.025, 0.0325, 0.0425],
        rEndKm: [0.1, 0.135, 0.18],
        soft: 1, vary: 0.35, // мягкий край и разброс размера, формы, плотности и срока жизни (доля)
        cloudLifeSec: [112, 108, 104], fadeFrom: 0.5, // даже самое короткое облачко (vary) тает позже следа «Тамира» (48–60 с)
        density: [1, 1, 0.85],
        puffs: [8, 10], sootPuffs: [2, 3], soot: 0.16, stretch: 0.1,
        // дневная вспышка: пик за 1–2 кадра, спад по экспоненте за ~0,22 с; ядро бело-жёлтое, ореол янтарный и сжимается.
        // Размер — не меньше flashPx[0] и не больше flashPx[1] долей высоты кадра: у Акко яркая точка, вблизи не шар
        flashKm: 0.035, flashSec: 0.18, flashMul: 1.45, flashPeakSec: 0.035, flashPx: [0.018, 0.05], warm: 0.8,
        glowSec: 0.12, bornSec: 0.03, hotSec: [0.2, 0.3], // дым рождается из вспышки через 0,03 с и светится изнутри ~0,3 с
        // плотный воздух: дуги гладкие (wobble — частота завитков), круто гнутся вниз (sag), вверх бьют слабо и коротко (upScale),
        // конус от тонкого начала к рыхлому прозрачному хвосту (cone), искры на концах крошечные (hotPx)
        sag: 0.42, bend: 0.55, grav: 0.55, wobble: 0.7, upScale: 0.45, cone: 0.7, hotPx: 5,
        streaks: [10, 14], streakKm: [0.035, 0.105], streakFlySec: [0.6, 2.4], streakLifeSec: [2.2, 7], streakWidthKm: [0.0009, 0.0033], streakAlpha: 0.92, ragged: 1,
        debris: [0, 0], debrisKm: [0.025, 0.08], // тёмные обломки читались как «конфетти»
        shockKm: 0.085, shockSec: 0.11, shockW: 0.16, shockAlpha: 0.2
      },
      'davids-sling': { // удар корпусом: сухой хлопок, мало копоти, редкие струи
        altKm: [5, 15, 30],
        rStartKm: [0.085, 0.12, 0.19],
        rEndKm: [0.32, 0.45, 0.64],
        cloudLifeSec: [125, 105, 80],
        density: [0.85, 0.65, 0.4],
        puffs: [6, 8], sootPuffs: [2, 2], soot: 0.35, stretch: 0.3,
        flashKm: 0.09, flashSec: 0.2,
        streaks: [5, 8], streakKm: [0.23, 0.38], streakFlySec: [1.2, 2.4], streakLifeSec: [14, 30], streakWidthKm: [0.004, 0.008], streakAlpha: 0.75,
        debris: [10, 16], debrisKm: [0.1, 0.3],
        shockKm: 0.32, shockSec: 0.14
      },
      'arrow-2': { // верхняя атмосфера: широкое разреженное облако без сажи, редкие короткие струи
        altKm: [8, 28, 45, 60],
        rStartKm: [0.12, 0.3, 0.45, 0.6],
        rEndKm: [0.45, 1.0, 1.5, 2.0], // 45–60 км — размер прежней оболочки «Хец-2»
        cloudLifeSec: [120, 95, 80, 65],
        density: [0.8, 0.42, 0.28, 0.2],
        puffs: [6, 8], sootPuffs: [2, 2], soot: 0.1, stretch: 0.35,
        flashKm: 0.32, flashSec: 0.34,
        streaks: [3, 6], streakKm: [0.7, 1.25], streakFlySec: [1.6, 3], streakLifeSec: [10, 20], streakWidthKm: [0.012, 0.024], streakAlpha: 0.7,
        debris: [8, 12], debrisKm: [0.4, 1.2],
        shockKm: 0.45, shockSec: 0.14
      }
    },
    // Поправка на цель: копоть, белизна и тёплые искры топлива
    targets: {
      uav: { soot: 1.3, sparks: 6 },
      cruise: { soot: 1.3, sparks: 8 },
      rocket: { soot: 0.6, sparks: 0 },
      other: { soot: 1, sparks: 0 }
    }
  };

  // Замедленные перехваты в самом симуляторе (трейлер и сцены Power это не затрагивает)
  const SIM_SLOWMO_FX_CONFIG = {
    viewPitch: -0.11, // камера на ~6° ниже точки встречи и смотрит чуть вверх: ракеты на фоне неба
    viewDist: [0.022, 0.09], // боковая дистанция, ед. (88–360 м); узкий экран телефона требует больше
    viewMargin: 1.04,
    cutSepUnits: 0.05, // с 200 м между ракетами: к концу поворота камеры они ещё у краёв кадра
    viewDriftRadSec: 0.022, // едва заметный облёт во время замедления
    cloudRadiusPerDist: 0.17, // радиус клуба в кинокадре не больше этой доли расстояния до камеры (кадр не тонет в дыму)
    flashSizePerDist: 0.07, // то же для вспышки
    streakAlphaMul: 0.45, // «усы» бледнее
    streakMaxKm: 0.022, // и не длиннее этого, когда перехват идёт в замедлении
    camInSec: 0.7, // перелёт камеры в боковой ракурс вместо склейки
    camInExoSec: 1.7, // то же для ореола «Хец»: до удара ~3 с, перелёт с орбиты длиннее и мягче
    camInExoSpring: 2.6, // 1/с: то же, когда камера уже рядом (слежение за ракетой): поворот ~1,5 с вместо ~0,6
    camOutSec: 1.3 // и обратно
  };

  // ── Стартовые облака (LAUNCH_PLUME_VFX_CONFIG): рисует solid-plume.js в своём пуле, все размеры в км ──
  // Опора облаков — низ 3D-модели ПУ (видимая земля), клубы обволакивания расставлены по всему её габариту.
  // jet — струя по −launchDir до земли и веер вдоль неё (у наклонных ПУ назад, у вертикальных во все стороны);
  // roll — приплюснутый вал газа (radiusKm — докуда растекается, puffKm — радиус клуба); engulf — облако вокруг ПУ
  // (padKm — запас за габаритом, boxFrac — радиус клуба не меньше этой доли полугабарита ПУ, sec — сколько
  // ПУ остаётся в дыму; revealSec — сколько потом ПУ постепенно проступает сквозь редеющие клубы, прижатые к ней); column — компактный столб вдоль оси пуска до
  // начала следа; dust — кольцо пыли; glow — тёплое пятно на земле и подсветка нижних клубов (sec — время, с);
  // far — пятно для дальнего вида; dustShare — доля пыльных клубов. Время — секунды симуляции (simDt)
  // Мягкая подложка под ПУ: радиальный спад с рваным краем, альфа в ноль задолго до края CircleGeometry (одна текстура на всех)
  let softPadTex = null;
  function softPadAlphaMap() {
    if (softPadTex) return softPadTex;
    const N = 128;
    const cv = document.createElement('canvas');
    cv.width = cv.height = N;
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(N, N);
    const ph = [Math.random() * 6.3, Math.random() * 6.3, Math.random() * 6.3];
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const u = (x + 0.5) / N - 0.5;
        const v = (y + 0.5) / N - 0.5;
        const r = Math.hypot(u, v) * 2;
        const an = Math.atan2(v, u);
        const n = 0.5 * Math.sin(an * 3 + ph[0]) + 0.3 * Math.sin(an * 7 + ph[1] + r * 4) + 0.2 * Math.sin(an * 13 + ph[2] - r * 9);
        const e = Math.min(1, Math.max(0, (0.82 + 0.1 * n - r) / 0.5));
        const g = Math.round(255 * e * e * (3 - 2 * e));
        const i = (y * N + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = g;
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    softPadTex = new THREE.CanvasTexture(cv);
    return softPadTex;
  }

  const ARROW_UNIT_SCALE = 0.00026; // 1 единица модели ПУ «Хец» = 1,04 м
  const LAUNCH_PLUME_VFX_CONFIG = {
    poolSize: 14000, // клубов на все стартовые облака (~100–210 на пуск): залп из 12 РСЗО + 4 «Хец» + 2 БР ≈ 2500; при переполнении
    // берётся самый поблёкший из ближайших к голове кольца слотов (самый старый по доле жизни), живая середина облака не крадётся
    poolSizeMobile: 3500,
    glowPoolSize: 16,
    groundLiftKm: 0.0005, // над опорой, плюс мягкое затухание у земли в шейдере
    profiles: {
      rocket: { // РСЗО: выброс назад 10–18 м × 3–6 м, пыль 18–25 м, дым на ПУ 0,6–1 с, подсветка 0,2–0,5 с
        timers: { smokeLifeSec: [10, 18], dustLifeSec: [12, 22] }, // остаточный дым / пыль висят после выхода ПУ (glowDuration = glow.sec, engulfPeak = engulf.sec)
        dustShare: 0.55,
        jet: { count: 15, lengthKm: [0.014, 0.026], widthKm: [0.005, 0.009], lifeSec: [3, 5], alpha: 0.76 },
        roll: { count: 18, radiusKm: [0.013, 0.024], puffKm: [0.0065, 0.011], lifeSec: [4.5, 7], alpha: 0.7 },
        engulf: { boxFrac: 0.6, count: 26, padKm: 0.003, swirlKm: 0.003, riseKm: 0.004, puffKm: [0.0055, 0.0095], sec: [1.0, 1.8], alpha: 0.86, revealSec: [1.5, 3] },
        column: { count: 10, heightKm: 0.03, sec: 0.3, accel: 150, puffKm: [0.004, 0.008], lifeSec: [2, 3], alpha: 0.5 },
        dust: { count: 18, radiusKm: [0.028, 0.042], puffKm: [0.005, 0.01], lifeSec: [2, 3.4], alpha: 0.5 },
        glow: { radiusKm: 0.008, sec: [0.3, 0.7], intensity: 0.8 },
        far: { radiusKm: 0.02, lifeSec: 5, alpha: 0.3 }
      },
      tamir: { // Iron Dome: выброс назад 14–22 м × 6–12 м, пыль 20–25 м, дым на ПУ 0,6–1,4 с, подсветка 0,4–0,9 с
        timers: { smokeLifeSec: [12, 22], dustLifeSec: [15, 25] }, // остаточный дым / пыль висят после выхода ПУ (glowDuration = glow.sec, engulfPeak = engulf.sec)
        dustShare: 0.25,
        jet: { count: 14, lengthKm: [0.014, 0.022], widthKm: [0.006, 0.012], lifeSec: [3, 5], alpha: 0.74 },
        roll: { count: 16, radiusKm: [0.012, 0.02], puffKm: [0.006, 0.01], lifeSec: [4, 6], alpha: 0.64 },
        engulf: { dome: 1, boxFrac: 0.6, count: 44, padKm: 0.002, swirlKm: 0.003, riseKm: 0.003, puffKm: [0.0045, 0.008], sec: [2.5, 4], alpha: 0.86, revealSec: [5, 9] },
        column: { count: 8, heightKm: 0.05, sec: 0.4, accel: 200, puffKm: [0.004, 0.008], lifeSec: [3, 4.5], alpha: 0.55 },
        dust: { count: 16, radiusKm: [0.02, 0.025], puffKm: [0.004, 0.007], lifeSec: [1.6, 2.6], alpha: 0.45 },
        glow: { radiusKm: 0.012, sec: [0.6, 1.2], intensity: 0.85 },
        far: { radiusKm: 0.03, lifeSec: 8, alpha: 0.35 }
      },
      stunner: { // «Праща Давида»: почти вертикально, вал 18–28 м, пыль 30–40 м, дым на ПУ 1–1,8 с, подсветка 0,5–1,2 с
        timers: { smokeLifeSec: [15, 28], dustLifeSec: [18, 32] }, // остаточный дым / пыль висят после выхода ПУ (glowDuration = glow.sec, engulfPeak = engulf.sec)
        dustShare: 0.2,
        jet: { count: 16, lengthKm: [0.03, 0.045], widthKm: [0.006, 0.01], lifeSec: [4, 6], alpha: 0.76 },
        roll: { count: 22, radiusKm: [0.018, 0.028], puffKm: [0.007, 0.012], lifeSec: [5, 8], alpha: 0.68 },
        engulf: { boxFrac: 0.45, count: 28, padKm: 0.003, swirlKm: 0.004, riseKm: 0.004, puffKm: [0.006, 0.01], sec: [2.0, 3.2], alpha: 0.88, revealSec: [2.5, 5] },
        column: { count: 10, heightKm: 0.07, sec: 0.5, accel: 120, puffKm: [0.005, 0.01], lifeSec: [4, 6], alpha: 0.58 },
        dust: { count: 18, radiusKm: [0.03, 0.04], puffKm: [0.005, 0.009], lifeSec: [1.8, 2.8], alpha: 0.45 },
        glow: { radiusKm: 0.016, sec: [0.8, 1.6], intensity: 0.9 },
        far: { radiusKm: 0.05, lifeSec: 10, alpha: 0.4 }
      },
      arrow2: { // Arrow-2/3: вертикально, вал 25–45 м, пыль 40–60 м, ПУ почти скрыта 1,5–2,5 с, подсветка 0,8–1,4 с
        timers: { smokeLifeSec: [22, 40], dustLifeSec: [25, 45] }, // остаточный дым / пыль висят после выхода ПУ (glowDuration = glow.sec, engulfPeak = engulf.sec)
        dustShare: 0.2,
        jet: { count: 18, lengthKm: [0.045, 0.07], widthKm: [0.008, 0.014], lifeSec: [5, 8], alpha: 0.78 },
        roll: { count: 28, radiusKm: [0.025, 0.045], puffKm: [0.009, 0.016], lifeSec: [7, 11], alpha: 0.72 },
        engulf: { boxFrac: 0.55, count: 46, padKm: 0.004, swirlKm: 0.005, riseKm: 0.006, puffKm: [0.009, 0.015], sec: [2.5, 4.5], alpha: 0.92, revealSec: [4, 8] },
        column: { count: 12, heightKm: 0.1, sec: 0.8, accel: 60, puffKm: [0.008, 0.016], lifeSec: [5, 8], alpha: 0.62 },
        dust: { count: 22, radiusKm: [0.04, 0.06], puffKm: [0.006, 0.011], lifeSec: [2, 3.2], alpha: 0.45 },
        glow: { radiusKm: 0.026, sec: [1.2, 2.2], intensity: 1.15 },
        far: { radiusKm: 0.09, lifeSec: 12, alpha: 0.45 }
      },
      ballistic: { // «Шахаб-3», «Гадр»: вертикально, вал 35–60 м, пыль 60–90 м, ПУ в дыму 2–4 с, яркая подсветка 1,8–2,5 с
        timers: { smokeLifeSec: [30, 55], dustLifeSec: [35, 70] }, // остаточный дым / пыль висят после выхода ПУ (glowDuration = glow.sec, engulfPeak = engulf.sec)
        dustShare: 0.55,
        jet: { count: 20, lengthKm: [0.035, 0.06], widthKm: [0.01, 0.018], lifeSec: [6, 9], alpha: 0.8 },
        roll: { count: 34, radiusKm: [0.035, 0.06], puffKm: [0.012, 0.022], lifeSec: [9, 14], alpha: 0.74, lateSec: 2.5 },
        engulf: { boxFrac: 0.6, count: 44, padKm: 0.005, swirlKm: 0.006, riseKm: 0.008, puffKm: [0.008, 0.014], sec: [3.5, 6.0], alpha: 0.9, revealSec: [6, 12] },
        column: { count: 16, heightKm: 0.3, sec: 3.2, accel: 10, // м/с²: разгон БР у стола, столб не выше ракеты
                  puffKm: [0.015, 0.035], lifeSec: [7, 11], alpha: 0.64 },
        dust: { count: 26, radiusKm: [0.06, 0.09], puffKm: [0.008, 0.014], lifeSec: [2.4, 3.6], alpha: 0.45 },
        glow: { radiusKm: 0.04, sec: [2.0, 3.5], intensity: 1.6 },
        far: { radiusKm: 0.12, lifeSec: 16, alpha: 0.5 }
      },
      pad: { // пусковые крылатых ракет и дронов: маленький выброс ускорителя назад
        timers: { smokeLifeSec: [10, 18], dustLifeSec: [12, 22] }, // остаточный дым / пыль висят после выхода ПУ (glowDuration = glow.sec, engulfPeak = engulf.sec)
        dustShare: 0.4,
        jet: { count: 8, lengthKm: [0.008, 0.014], widthKm: [0.003, 0.005], lifeSec: [2.5, 4], alpha: 0.62 },
        roll: { count: 10, radiusKm: [0.008, 0.014], puffKm: [0.004, 0.007], lifeSec: [3, 5], alpha: 0.56 },
        engulf: { boxFrac: 0.4, count: 10, padKm: 0.0015, swirlKm: 0.002, riseKm: 0.002, puffKm: [0.0025, 0.004], sec: [0.6, 1.0], alpha: 0.78, revealSec: [1.5, 3] },
        column: { count: 5, heightKm: 0.03, sec: 0.4, accel: 30, puffKm: [0.003, 0.006], lifeSec: [2, 3], alpha: 0.45 },
        dust: { count: 10, radiusKm: [0.015, 0.022], puffKm: [0.003, 0.005], lifeSec: [1.2, 2], alpha: 0.4 },
        glow: { radiusKm: 0.008, sec: [0.2, 0.4], intensity: 0.6 },
        far: { radiusKm: 0.02, lifeSec: 5, alpha: 0.3 }
      },
      arrow3: null // как arrow2, заполняется ниже
    },
    // Тонкая линия траектории у площадки в первые секунды приглушена: из облака выходит дымный след, а не полоса
    trailLine: { nearCamUnits: [0.4, 2.5], fadeInSec: [1, 7], minMul: 0.15 }
  };
  // «Хец» по кадрам настоящих пусков (Пальмахим 2013, Аляска 2019): из ствола вверх бьёт бурый клуб, газоотбойник
  // гонит в стороны два высоких вала, подсвеченных факелом; размеры — под установку в натуральную величину
  LAUNCH_PLUME_VFX_CONFIG.profiles.arrow2 = {
    timers: { smokeLifeSec: [22, 40], dustLifeSec: [25, 45] },
    dustShare: 0.25,
    jet: { count: 14, lengthKm: [0.01, 0.018], widthKm: [0.004, 0.007], lifeSec: [5, 8], alpha: 0.78 },
    roll: { count: 24, radiusKm: [0.01, 0.026], puffKm: [0.004, 0.0075], lifeSec: [7, 11], alpha: 0.7, lateSec: 0.7 },
    engulf: { skirt: 1, boxFrac: 0.5, count: 40, padKm: 0.0015, swirlKm: 0.003, riseKm: 0.003, puffKm: [0.0025, 0.0042], sec: [2.5, 4.5], alpha: 0.9, revealSec: [4, 8] },
    column: { count: 14, heightKm: 0.045, sec: 0.8, accel: 60, puffKm: [0.0022, 0.0045], lifeSec: [5, 8], alpha: 0.6 },
    wings: { count: 84, radiusKm: [0.005, 0.024], heightKm: [0.002, 0.013], puffKm: [0.0042, 0.0085], lateSec: 1.0, alpha: 0.74 },
    cough: { count: 22, heightKm: [0.004, 0.017], puffKm: [0.0011, 0.003], alpha: 0.5 },
    dust: { count: 26, radiusKm: [0.016, 0.031], puffKm: [0.005, 0.0085], lifeSec: [2, 3.2], alpha: 0.34 },
    glow: { radiusKm: 0.018, sec: [1.8, 2.8], intensity: 1.15 },
    far: { radiusKm: 0.045, lifeSec: 12, alpha: 0.4 }
  };
  LAUNCH_PLUME_VFX_CONFIG.profiles.arrow3 = LAUNCH_PLUME_VFX_CONFIG.profiles.arrow2;
  // «Тамир» и «Станнер»: облако под установки в натуральную величину (раньше они были крупнее почти в 5 раз)
  Object.assign(LAUNCH_PLUME_VFX_CONFIG.profiles.tamir, {
    jet: { count: 14, lengthKm: [0.007, 0.012], widthKm: [0.003, 0.005], lifeSec: [3, 5], alpha: 0.74 },
    roll: { count: 18, radiusKm: [0.005, 0.011], puffKm: [0.0026, 0.0048], lifeSec: [4, 6], alpha: 0.64 },
    engulf: { skirt: 1, dome: 1, boxFrac: 0.6, count: 44, padKm: 0.0008, swirlKm: 0.002, riseKm: 0.002, puffKm: [0.0017, 0.003], sec: [2.5, 4], alpha: 0.86, revealSec: [5, 9] },
    column: { count: 22, heightKm: 0.03, sec: 0.4, accel: 200, puffKm: [0.0008, 0.0022], lifeSec: [3, 4.5], alpha: 0.4 },
    dust: { count: 16, radiusKm: [0.009, 0.014], puffKm: [0.0022, 0.004], lifeSec: [1.6, 2.6], alpha: 0.45 },
    glow: { radiusKm: 0.007, sec: [0.6, 1.2], intensity: 0.85 },
    far: { radiusKm: 0.02, lifeSec: 8, alpha: 0.35 }
  });
  Object.assign(LAUNCH_PLUME_VFX_CONFIG.profiles.stunner, {
    jet: { count: 16, lengthKm: [0.01, 0.017], widthKm: [0.0032, 0.0055], lifeSec: [4, 6], alpha: 0.76 },
    roll: { count: 26, radiusKm: [0.007, 0.017], puffKm: [0.0032, 0.006], lifeSec: [5, 8], alpha: 0.68 },
    engulf: { skirt: 1, boxFrac: 0.45, count: 34, padKm: 0.0012, swirlKm: 0.0025, riseKm: 0.0025, puffKm: [0.0022, 0.0038], sec: [2.0, 3.2], alpha: 0.88, revealSec: [2.5, 5] },
    column: { count: 12, heightKm: 0.04, sec: 0.5, accel: 120, puffKm: [0.0018, 0.004], lifeSec: [4, 6], alpha: 0.58 },
    dust: { count: 18, radiusKm: [0.014, 0.022], puffKm: [0.003, 0.0055], lifeSec: [1.8, 2.8], alpha: 0.45 },
    glow: { radiusKm: 0.01, sec: [0.8, 1.6], intensity: 0.9 },
    far: { radiusKm: 0.03, lifeSec: 10, alpha: 0.4 }
  });
  { // грузовик «Сумара» в полтора раза длиннее пикапа, и ускоритель ракеты мощнее: дыма у установки больше
    const P = LAUNCH_PLUME_VFX_CONFIG.profiles.pad;
    LAUNCH_PLUME_VFX_CONFIG.profiles.padTruck = { ...P,
      jet: { ...P.jet, count: 14, lengthKm: [0.012, 0.02], widthKm: [0.004, 0.007] },
      roll: { ...P.roll, count: 16, radiusKm: [0.01, 0.018], puffKm: [0.005, 0.009] },
      engulf: { ...P.engulf, count: 24, boxFrac: 0.5, puffKm: [0.0032, 0.0048], sec: [0.8, 1.2] } };
  }
  window.LAUNCH_PLUME_VFX_CONFIG = LAUNCH_PLUME_VFX_CONFIG;

  // ── Высотный шлейф «Пращи Давида» (рисует лента solid-plume.js). Не связан с облаком у ПУ: у него свой срок жизни.
  // Секунды — симуляции (simDt), x — возраст точки в долях её срока. Остальные ракеты сюда не смотрят
  window.HIGH_TRAIL_VFX_CONFIG = {
    segPool: 64000, segPoolMobile: 16000, // отрезков ленты на всех: один пуск «Пращи» с манёврами у цели — до 1500, это залп из 14 без кражи чужих отрезков
    stunner: {
      trailLifetimeSec: [75, 95], // срок жизни полосы выше altFullKm
      lowFrac: 0.4,               // у земли — эта доля срока (30–38 с), между altLowKm и altFullKm плавно
      altLowKm: 0.05, altFullKm: 0.95,
      expandSec: 9,               // за это время (в e раз) узкая полоса раскрывается от r0 до r1
      widenLate: 1.1,             // к концу жизни ещё во столько раз шире: ×(1 + widenLate·x)
      opacityLate: 0.45,          // плотность перед концом жизни, доля начальной
      fadeFrom: 0.86,             // до этой доли срока след не гаснет в ноль
      skyMix: 0.65,               // сколько цвета неба в самом старом дыме
      turbKm: 0.035,              // размах медленного изгиба полосы в спокойном воздухе
      phases: { booster: 1, sustain: 0.62, terminal: 0.5 }, // плотность дыма по участкам двигателя
      riseSec: 0.3, coastSec: 0.9 // разгорание и спад: на инерции след почти сразу становится прозрачным
    }
  };

  // ── VFX факела ЖРД для дальних БР (ballisticMid «Гадр», ballisticSpace «Шахаб-3») ──
  // Чисто визуальный эффект: не влияет на физику, траектории, скорость и высоту разделения.
  // Длины/радиусы в км (× KM_TO_UNITS), время в секундах СИМУЛЯЦИИ (simDt).
  const LIQUID_PLUME_VFX_CONFIG = {
    poolSize: 8,
    // Высотные слои: плотный воздух → переходный слой (smoothstep) → разреженная атмосфера/вакуум
    denseMaxAltKm: 22,          // ниже — узкий плотный факел
    transitionEndAltKm: 55,     // 22–55 км: раскрытие конуса и смещение цвета к опаловому
    vacuumFullAltKm: 80,        // 55–80 км: полный широкий веер «медузы»
    lengthDenseKm: 0.05,        // км: длина факела в плотном воздухе
    // Длина/радиус — внешней вуали (меш); плотная внутренняя часть — доля innerLenFrac/innerWidthFrac от неё
    lengthTransitionKm: 6.0,    // км: вуаль на 55 км (ядро ~2,7 км)
    lengthVacuumKm: 14.0,       // км: вуаль на 80 км (ядро ~6,3 км)
    lengthHighKm: 18.0,         // км: вуаль выше highAltKm (ядро ~8 км)
    highAltKm: 120,
    radiusDenseKm: 0.0035,      // км: радиус среза факела в плотном воздухе
    radiusTransitionKm: 1.3,    // км: вуаль ~2,6 км в ширину на 55 км (ядро ~1,2 км)
    radiusVacuumKm: 2.0,        // км: вуаль ~4 км на 80 км (ядро ~1,8 км)
    radiusHighKm: 2.4,          // км: вуаль ~4,8 км выше highAltKm (ядро ~2,2 км)
    // Плотная часть — доля размеров вуали по слоям [переход ~55–60 км, вакуум ~80–85 км, выше highAltKm]:
    // ядро ≈ 5,0 × 1,6 км на 60 км, ≈ 8,4 × 2,3 км на 85 км, ≈ 8,1 × 2,2 км выше 120 км
    innerLenFrac: [0.75, 0.6, 0.45],
    innerWidthFrac: [0.6, 0.58, 0.45],
    veilStrength: 0.55,         // плотность внешней вуали ночью/с орбиты
    veilDayMul: 0.35,           // днём угадывается широкий колокол, без белого пятна; ночью/в сумерках/с орбиты — полностью
    dayLengthMul: 0.6,          // днём видимая длина ~60%: внешняя вуаль тает раньше
    trailHideMul: 0.6,          // тонкая линия траектории прячется за веером на эту долю длины вуали
    nozzleOffsetKm: { ballistic: 0.0075, ghadr: 0.0067 }, // км: от центра корпуса до среза сопла
    coreRadiusKm: 0.004,        // км: яркая точка сопла
    denseOpacity: 0.55,         // чистый тонкий выхлоп (менее дымный, чем у РДТТ)
    transitionOpacity: 0.4,
    vacuumDayOpacity: 0.2,      // под дневным небом — деликатная дымка
    vacuumNightOpacity: 0.65,   // на тёмном фоне / с орбиты — выразительный ореол
    noiseScale: 3.0,
    noiseScrollSpeed: 1.4,
    sunGlowStrength: 0.8,
    mecoFadeMinSec: 0.4,        // с: отсечка тяги в плотном воздухе
    mecoFadeMaxSec: 1.2,        // с: отсечка в вакууме (веер рассеивается дольше)
    // Размеры только физические (км × KM_TO_UNITS): никаких долей дистанции камеры — с отдалением факел честно уменьшается
    takeoverAltKm: 34,          // 22–34 км: ближний факел из solid-plume.js плавно уступает место этому
    // Шлейф траектории (THREE.Line, толщина 1 px — регулируется только прозрачностью)
    trailOpacityLow: 0.92,
    trailOpacityHigh: 0.4,
    trailOpacityPostMeco: 0.22,
    trailFadeAltStartKm: 10,
    trailFadeAltEndKm: 80,
    trailMecoFadeSec: 8,
    renderOrder: 23             // после шлейфов (19), гало (20–22) и облаков (14)
  };

  // Компактный 2D-спрайт подписи в 3D-пространстве
  // подписи перерисовываются при смене языка: помним живые спрайты и их исходный текст
  const labelSprites = new Set();
  function makeLabelSprite(text, color = '#e2e8f0', bg = 'rgba(5, 12, 24, 0.58)') {
    const source = String(text);
    if (window.i18n) text = window.i18n.tr(source);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const font = '600 18px Inter, Segoe UI, sans-serif';
    ctx.font = font;
    const w = Math.ceil(ctx.measureText(text).width) + 20;
    const h = 30;
    canvas.width = w;
    canvas.height = h;

    ctx.font = font;
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.roundRect(2, 2, w - 4, h - 4, 7);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2 + 1);

    const tex = new THREE.CanvasTexture(canvas);
    tex.minFilter = THREE.LinearFilter;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.9, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.userData.aspect = w / h;
    sprite.userData.label = { source, color, bg, lang: window.getLanguage ? window.getLanguage() : 'ru' };
    labelSprites.add(sprite);
    return sprite;
  }

  if (window.i18n) window.i18n.onChange((lang) => {
    labelSprites.forEach((sprite) => {
      const L = sprite.userData.label;
      if (!sprite.parent) { labelSprites.delete(sprite); return; } // снятые со сцены забываем
      if (L.lang === lang) return;
      const fresh = makeLabelSprite(L.source, L.color, L.bg);
      labelSprites.delete(fresh);
      const oldW = sprite.userData.aspect;
      sprite.material.map.dispose();
      sprite.material.map = fresh.material.map;
      sprite.material.needsUpdate = true;
      sprite.userData.aspect = fresh.userData.aspect;
      sprite.scale.x *= fresh.userData.aspect / oldW;
      fresh.material.dispose();
      L.lang = lang;
    });
  });

  // Видимая траектория «Тамира» («Железный купол»). Только картинка: физика, время и точка перехвата не меняются
  // Повторный пуск после промаха запрещён, если цель вот-вот упадёт или встреча выйдет у самой земли
  // «Тамир»: пороги пуска (цель и расчётная точка встречи) и сброса захвата в полёте; после промаха второго пуска нет
  const TAMIR_MIN_ALT_KM = 2.0;
  const TAMIR_MIN_TTI_SEC = 10;
  const TAMIR_MIN_PIP_AGL_KM = 1.2; // и не ниже этого над самой землёй: в горах 2 км над морем — это уже низко
  const TAMIR_LOW_FLYER_TTI_SEC = 5; // БПЛА и крылатые всегда летят низко: пороги высоты не для них, только время до удара
  const TAMIR_ABORT_ALT_KM = 1.2;
  const REENGAGE_MIN_TTI_SEC = 9;
  const REENGAGE_MIN_PIP_KM = 1.7;

  const TAMIR_ARC_CONFIG = {
    arc: 0.1, sBend: 0.008, // ВЫСОТА ДУГИ и РАЗБРОС S-ИЗГИБА (доли дальности пуска)
    wave: 0.02, waveFrom: 0.5, waveTo: 0.97, // ЛЁГКИЙ ИЗГИБ ДЫМА во второй половине дуги; к точке встречи сходит на нет
    lowArcMul: 0.2, lowSMul: 0.5, // близкий низкий перехват: почти плоско
    accelSec: 4, decel: 0.25, // разгон, с; на сколько гаснет скорость после половины пути
    handle: 0.55, // длина «ручки» на старте (доля дальности): чем больше, тем плавнее разворот
    noseLead: 0.35, flameDim: 0.6,
    follow: 1 // как быстро дуга идёт за уточнённой точкой встречи
  };

  window.TAMIR_ARC_CONFIG = TAMIR_ARC_CONFIG; // сценарий Power 4 временно смягчает дугу

  // Пройденный «путь» к моменту t при профиле: резкий разгон → крейсер → замедление после T/2 (без аллокаций)
  function tamirTravel(t, T) {
    const C = TAMIR_ARC_CONFIG;
    const ta = Math.max(0.05, Math.min(C.accelSec, 0.15 * T));
    const x = Math.min(1, t / ta);
    let d = 0.05 * Math.min(t, ta) + 0.95 * ta * (x * x * x - 0.5 * x * x * x * x) + Math.max(0, t - ta);
    const half = 0.5 * T;
    const y = Math.max(0, Math.min(1, (t - half) / half));
    d -= C.decel * half * (y * y * y - 0.5 * y * y * y * y);
    return d;
  }

  // Метки ракет вдали рисовались квадратами: точкам нужна круглая картинка
  let dotTexture = null;
  function dotMap() {
    if (dotTexture) return dotTexture;
    const cv = document.createElement('canvas');
    cv.width = cv.height = 32;
    const g = cv.getContext('2d');
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(16, 16, 15, 0, Math.PI * 2);
    g.fill();
    dotTexture = new THREE.CanvasTexture(cv);
    return dotTexture;
  }

  // Карта погоды и шум облаков: чистый счёт без сцены, выполняется в отдельном потоке (_cloudMap)
  function cloudWeatherData(W, H, lons, lats, seed) {
    let rng = seed || 1337;
    const rand = () => {
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
      return rng / 4294967296;
    };
    const hash = (x, y) => {
      let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + seed) | 0;
      n = Math.imul(n ^ (n >>> 13), 1274126177);
      return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
    };
    const noise = (x, y) => {
      const ix = Math.floor(x), iy = Math.floor(y);
      const fx = x - ix, fy = y - iy;
      const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
      const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
      return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
    };
    const fbm = (x, y, oct) => {
      let v = 0, amp = 0.5, sum = 0;
      for (let o = 0; o < oct; o++) {
        v += noise(x, y) * amp;
        sum += amp;
        x = x * 2.03 + 17.1;
        y = y * 2.03 + 9.7;
        amp *= 0.5;
      }
      return v / sum;
    };
    const smooth = (a, b, v) => {
      const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };

    // Климат: где облака вероятнее (Европа, Чёрное море, Кавказ, тропики), где почти всегда ясно (Сахара, Аравия)
    const zones = [
      { lat: 50, lon: 25, rLat: 12, rLon: 34, k: 0.13 },
      { lat: 41, lon: 41, rLat: 6, rLon: 14, k: 0.09 },
      { lat: 37, lon: 18, rLat: 7, rLon: 16, k: 0.05 },
      { lat: 6, lon: 30, rLat: 9, rLon: 60, k: 0.13 },
      { lat: 25, lon: 12, rLat: 8, rLon: 24, k: -0.13 },
      { lat: 22, lon: 48, rLat: 8, rLon: 12, k: -0.11 },
      // Главный район игры: сплошной фронт здесь реже, чтобы карта оставалась читаемой
      { lat: 31.8, lon: 35, rLat: 2.8, rLon: 2.8, k: -0.09 }
    ];
    // Циклоны: закрученные спирали облаков, каждый раз в других местах
    const storms = [];
    const stormCount = 2 + Math.floor(rand() * 3);
    for (let i = 0; i < stormCount; i++) {
      storms.push({ lat: 35 + rand() * 20, lon: -6 + rand() * 78, r: 4.5 + rand() * 4.5, turn: 2.2 + rand() * 1.6, ph: rand() * 6.28 });
    }
    // Атмосферные фронты: длинные изогнутые полосы
    const fronts = [];
    const frontCount = 3 + Math.floor(rand() * 3);
    for (let i = 0; i < frontCount; i++) {
      fronts.push({
        lat: 18 + rand() * 34, lon: -4 + rand() * 80, ang: -0.9 + rand() * 1.5,
        len: 9 + rand() * 13, wid: 0.9 + rand() * 1.5, bend: (rand() - 0.5) * 0.07
      });
    }

    // Несколько кучевых полей всегда есть в районе Израиля, каждый раз в других местах
    const local = [];
    for (let i = 0; i < 5; i++) {
      local.push({ lat: 29.4 + rand() * 5, lon: 31.6 + rand() * 6.4, rLat: 0.35 + rand() * 0.7, rLon: 0.5 + rand() * 1.1 });
    }

    const data = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const ll = { lat: lats[y], lon: lons[x] };
        const u = ll.lon * 0.11;
        const v = ll.lat * 0.13;
        // Искажение координат шумом даёт вытянутые, закрученные массивы вместо круглых пятен
        const wx = (fbm(u + 31, v + 7, 3) - 0.5) * 3.4;
        const wy = (fbm(u - 12, v + 53, 3) - 0.5) * 2.6;
        let c = (fbm(u * 0.8 + wx, v * 1.25 + wy, 5) - 0.5) * 1.9 + 0.375;
        const type = smooth(0.40, 0.58, fbm(u * 0.9 + 77 + wy * 0.4, v * 0.9 - 41, 3));
        for (const z of zones) {
          const dLat = (ll.lat - z.lat) / z.rLat;
          const dLon = (ll.lon - z.lon) / z.rLon;
          c += z.k * 1.35 * Math.exp(-(dLat * dLat + dLon * dLon));
        }
        // Поля мелких кучевых облаков хорошей погоды: рассыпаны везде, кроме сухих пустынь
        const fair = fbm(u * 2.6 - wx * 0.6 + 140, v * 2.8 + wy * 0.6, 4);
        c = Math.max(c, 0.36 + 0.28 * smooth(0.42, 0.64, fair) + (c < 0.22 ? -0.10 : 0));
        for (const f of local) {
          const dy = (ll.lat - f.lat) / f.rLat + wy * 0.5;
          const dx = (ll.lon - f.lon) / f.rLon + wx * 0.4;
          c = Math.max(c, 0.57 * Math.exp(-(dx * dx + dy * dy) * 0.7));
        }
        let strat = 0;
        for (const s of storms) {
          const dy = ll.lat - s.lat;
          const dx = (ll.lon - s.lon) * 0.76;
          const r = Math.hypot(dx, dy) / s.r;
          if (r > 1.5) continue;
          const arm = Math.cos(2 * (Math.atan2(dy, dx) + s.turn * Math.log(r + 0.12)) + s.ph + wx * 0.5);
          const k = (smooth(1.5, 0.55, r) * (0.10 + 0.34 * smooth(-0.1, 0.9, arm)) + 0.22 * smooth(0.32, 0.1, r)) - 0.12 * smooth(1.5, 0.8, r) * smooth(0.1, -0.8, arm);
          c += k;
          strat = Math.max(strat, smooth(1.3, 0.4, r));
        }
        for (const f of fronts) {
          const dy = ll.lat - f.lat + wy * 0.5;
          const dx = (ll.lon - f.lon) * 0.85;
          const along = dx * Math.cos(f.ang) + dy * Math.sin(f.ang);
          const across = -dx * Math.sin(f.ang) + dy * Math.cos(f.ang) + f.bend * along * along;
          const k = Math.exp(-Math.pow(along / f.len, 4) - Math.pow(across / f.wid, 2));
          c += k * 0.30;
          strat = Math.max(strat, k * 0.7);
        }
        const q = (y * W + x) * 4;
        data[q] = Math.round(255 * Math.max(0, Math.min(0.90, c)));
        data[q + 1] = Math.round(255 * type * (1 - strat * 0.8) * 0.9);
        // Плавный сдвиг координат шума: узор не повторяется и не выстраивается в решётку
        data[q + 2] = Math.round(255 * fbm(u * 1.9 + 211, v * 1.9 + 17, 2));
        data[q + 3] = Math.round(255 * fbm(u * 1.9 - 63, v * 1.9 + 129, 2));
      }
    }
    return data;
  }

  function cloudNoiseData(N) {
    const data = new Uint8Array(N * N * 4);
    const hash = (x, y, o) => {
      let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(o, 1442695041)) | 0;
      n = Math.imul(n ^ (n >>> 13), 1274126177);
      return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
    };
    const R = new Float32Array(N * N);
    const G = new Float32Array(N * N);
    const addValue = (per, amp, o) => {
      for (let y = 0; y < N; y++) {
        const fy0 = (y / N) * per, iy = Math.floor(fy0), fy = fy0 - iy, uy = fy * fy * (3 - 2 * fy);
        for (let x = 0; x < N; x++) {
          const fx0 = (x / N) * per, ix = Math.floor(fx0), fx = fx0 - ix, ux = fx * fx * (3 - 2 * fx);
          const x1 = (ix + 1) % per, y1 = (iy + 1) % per;
          const a = hash(ix, iy, o), b = hash(x1, iy, o), c = hash(ix, y1, o), d = hash(x1, y1, o);
          R[y * N + x] += (a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy) * amp;
        }
      }
    };
    const addWorley = (per, amp, o) => {
      const px = new Float32Array(per * per), py = new Float32Array(per * per);
      for (let j = 0; j < per; j++) for (let i = 0; i < per; i++) {
        px[j * per + i] = hash(i, j, o);
        py[j * per + i] = hash(i, j, o + 50);
      }
      for (let y = 0; y < N; y++) {
        const fy = (y / N) * per, iy = Math.floor(fy);
        for (let x = 0; x < N; x++) {
          const fx = (x / N) * per, ix = Math.floor(fx);
          let best = 9;
          for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
            const k = ((iy + j + per) % per) * per + ((ix + i + per) % per);
            const dx = ix + i + px[k] - fx, dy = iy + j + py[k] - fy;
            const d = dx * dx + dy * dy;
            if (d < best) best = d;
          }
          G[y * N + x] += Math.max(0, 1 - Math.sqrt(best)) * amp;
        }
      }
    };
    [[4, 0.5], [8, 0.27], [16, 0.14], [32, 0.08], [64, 0.045], [128, 0.025]].forEach(([p, a], i) => addValue(p, a, i + 1));
    [[7, 0.5], [15, 0.28], [31, 0.15], [63, 0.07]].forEach(([p, a], i) => addWorley(p, a, i + 11));
    // Растягиваем на весь диапазон 0..1, чтобы порог покрытия в шейдере работал предсказуемо
    const norm = (src, ch) => {
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < src.length; i++) { lo = Math.min(lo, src[i]); hi = Math.max(hi, src[i]); }
      for (let i = 0; i < src.length; i++) data[i * 4 + ch] = Math.round((255 * (src[i] - lo)) / (hi - lo));
    };
    norm(R, 0);
    norm(G, 1);
    for (let i = 3; i < data.length; i += 4) data[i] = 255;
    return data;
  }

  class DefenseEngine3D {
    constructor(canvas, callbacks = {}) {
      this.canvas = canvas;
      this.callbacks = callbacks;
      // Чистый старт по умолчанию: при загрузке / F5 на карте нет ни батарей ПВО, ни ПУ угроз!
      // Стандартный шаблон (4 ПВО в Тель-Авиве + 5 ПУ угроз) загружается по кнопке «Загрузить шаблон».
      this.systems = [];
      this.visibleLayers = {};
      this.selectedSystemId = null;
      this.mapStyle = 'satellite';
      this.autoRotate = false;
      this.showDomes = false; // При загрузке / F5 купола выключены
      this.individualDomes = {}; // Индивидуальное включение купола для конкретной выбранной батареи ПВО
      this.showAtmosphere = true; // Реалистичная 1:1 видимая атмосфера (0–100 км до линии Кармана)
      this.showTerrain3D = true; // Реалистичный 1:1 3D-рельеф гор (Хермон, Кармель, Голаны, Галилея, Иерусалим, Негев)
      this.showBorders = true; // Видимые границы стран (прилегают к 3D-рельефу и скрываются за горами)
      this.showHaze = true; // Воздушная перспектива: дальние участки карты растворяются в голубоватой дымке
      this.showClouds = true; // прежние «Облака»: включены по умолчанию
      this.showClouds2 = false; // «Облака 2» (clouds2.js): включаются переключателем
      this.menuIdleOrbit = false; // Камера стоит строго стабильно и не крутится сама по себе
      // Перелёт камеры в замедление и обратно: два заранее созданных снимка, без аллокаций в кадре
      this._camShown = { yaw: 0, pitch: 0, distance: 1, targetX: 0, targetY: 0, targetZ: 0 };
      this._camBlend = { yaw: 0, pitch: 0, distance: 1, targetX: 0, targetY: 0, targetZ: 0 };
      this._camShownOk = false;
      this._camBlendT = 0;
      this._camBlendDur = 0;
      this.systemPk = {
        'iron-dome': 90,
        'davids-sling': 92,
        'arrow-2': 95,
        'arrow-3': 96
      };
      this.showTrails = false; // По умолчанию шлейфы скрыты
      this.autoFlyToLauncher = false; // По умолчанию автоподлёт камеры к ПУ выключен
      this.cinematicIntercept = false; // По умолчанию выключено — включается кнопкой «Приближение и замедление перехвата»
      this.slowMoHoldTimer = 0;
      this.stageSlowMoTimer = 0;
      this.slowMoFocusPos = null;
      this.showDebris = false; // Отметки обломков (отработавшие ступени): по умолчанию скрыты, отдельно от боевых целей
      this.showDots = true; // Искусственные маркеры-точки на карте (выкл = чистый реальный масштаб 3D-моделей)
      this.showLabels = false; // При загрузке / F5 подписи выключены
      this.showBatteryMarkers = false; // Отметки точек расположения ПВО на карте
      this.showThreatLauncherMarkers = false; // Отметки точек расположения ПУ угроз на карте
      this.placementMode = null; // { category: 'defense'|'threat'|'threat-target'|'threat-move', ... }
      this.placementRangePreview = null;
      this.customBatteryCounter = 1;
      this.launcherIdCounter = 0;
      this.soundEnabled = true; // Пространственный звук двигателей Гадр, Шахаб-3, РСЗО, БПЛА и перехватчиков
      this.audioCtx = null;
      this.rocketAudio = null;
      this.uavAudio = null;
      this.trailerRunning = false;
      this.menuLocked = true;
      this.trailerSpeedMult = 1;
      this.trailerTimers = [];
      this.timeScale = 1; // 1 = честное реальное время (0.01× .. 100×)

      // Камера (строго НАД поверхностью: pitch 0.06..1.54, фокус на уровне земли targetY = 0)
      this.camState = {
        yaw: 0.05,
        pitch: 0.58,
        distance: 280,
        targetX: 0,
        targetY: 0,
        targetZ: -8
      };
      this.targetCam = { ...this.camState };

      this.time = 0;
      this.lastTs = performance.now();

      this.threats = [];
      this.interceptors = [];
      this.lasers = [];
      this.explosions = [];
      this.particles = [];
      this.fadingWakes = [];
      this._pendingLaunchTimers = [];
      this.focusedThreatId = null;
      this.lastTelemetryPush = 0;
      this.stats = { launched: 0, interceptorsLaunched: 0, intercepted: 0, missed: 0 };

      // Карта на экране: можно качать тяжёлые записи ударов. Первый пуск не ждёт карту
      window.PVO_MAP_READY = new Promise((done) => (this._mapReady = done));
      this._initThree();
      this.glowTex = this._makeSoftGlowTexture();
      this._warmQueue = ['uav', 'rocket', 'cruise', 'ghadr', 'ballistic', 'tamir', 'stunner', 'arrow2', 'arrow3'];
      this.tamirSparkTex = this._makeTamirSparkTexture();
      this.reentryRibbonTex = this._makeReentryRibbonTexture();
      this.reentrySmokeTex = this._makeReentrySmokeTexture();
      this.reentryBowTex = this._makeReentryBowTexture();
      this._buildMapLayers();
      this._buildAtmosphere();
      this._buildVacuumHaloPool();
      this._buildExoHaloPool(); // Тип C: гало высотного перехвата
      this._buildLiquidPlumePool();
      this._buildAtmoInterceptPool(); // атмосферный перехват
      // Удар РСЗО о землю (ground-impact.js): вспышка, грунт, пыль, дым и звук с задержкой
      this.groundImpact = window.GroundImpact ? new window.GroundImpact(this.scene, this._gasNoise, this.atmosphereUniforms.uSunDir) : null;
      // Удар БПЛА о землю (uav-explosion.js): объёмный огонь и дым, выброс грунта, отсвет и тень
      this.uavExplosion = window.UavExplosion && this.renderer.capabilities.isWebGL2 ? new window.UavExplosion(this.scene, this.atmosphereUniforms.uSunDir) : null;
      // Крылатая ракета и РСЗО у земли: тот же объёмный дым (cruise-explosion.js, grad-explosion.js), шум общий с БПЛА
      const blastVol = this.uavExplosion && this.uavExplosion.vol, gl2 = this.renderer.capabilities.isWebGL2;
      this.cruiseExplosion = window.CruiseExplosion && gl2 ? new window.CruiseExplosion(this.scene, this.atmosphereUniforms.uSunDir, blastVol) : null;
      this.gradExplosion = window.GradExplosion && this.groundImpact && gl2 ? new window.GradExplosion(this.scene, this.atmosphereUniforms.uSunDir, blastVol) : null;
      // «Гадр» и «Шахаб-3» у земли: грибовидный взрыв с ударной волной (ballistic-explosion.js), «Шахаб» на 12% крупнее
      this.ghadrExplosion = window.BallisticExplosion && gl2 ? new window.BallisticExplosion(this.scene, this.atmosphereUniforms.uSunDir, blastVol, 1) : null;
      this.ballisticExplosion = window.BallisticExplosion && gl2 ? new window.BallisticExplosion(this.scene, this.atmosphereUniforms.uSunDir, blastVol, 1.12) : null;
      // прежний дым РСЗО не рисуется; звук с задержкой и след гари по-прежнему ведёт groundImpact
      if (this.gradExplosion) this.groundImpact.slots.forEach((s) => s.mesh.layers.disableAll());
      // Звук удара БПЛА (uav-impact-audio.js): записи декодируются заранее, задержка идёт по simDt
      this.uavImpactAudio = window.UavImpactAudio ? new window.UavImpactAudio() : null;
      this.cruiseImpactAudio = window.CruiseImpactAudio ? new window.CruiseImpactAudio() : null; // удар крылатой ракеты: свой звук
      this.ballisticImpactAudio = window.BallisticImpactAudio ? new window.BallisticImpactAudio() : null; // «Гадр» и «Шахаб-3»
      this.stageImpact = window.StageImpact && gl2 ? new window.StageImpact(this.scene, this.atmosphereUniforms.uSunDir, blastVol) : null; // удар отработавшей ступени
      this.stageImpactAudio = window.StageImpactAudio ? new window.StageImpactAudio() : null;
      this.blastView = window.BlastView && gl2 ? new window.BlastView(this) : null; // взрывы у самой камеры и за техникой (blast-view.js)
      this._uavImpactPos = new THREE.Vector3();
      this._uavEngineCut = 0; // громкость мотора, который обрывается в этом кадре
      this._uavCutUntil = 0;
      this._uavImpactListen = (e) => {
        const p = this._uavImpactPos.set(e.x, e.y, e.z), d = this.camera.position.distanceTo(p);
        if (window.UAV_IMPACT_AUDIO_CONFIG.engineHold) this._uavEngineCut = Math.max(this._uavEngineCut, this._uavBuzz(d));
        if (!this.soundEnabled || this.timeScale === 0 || !this._ensureRocketAudio()) return;
        const m = this.camera.matrixWorld.elements, c = this.camera.position; // проекция на правую сторону камеры
        const pan = d > 1e-6 ? (0.6 * ((e.x - c.x) * m[0] + (e.y - c.y) * m[1] + (e.z - c.z) * m[2])) / d : 0;
        if (!this._playFollowed(() => this.uavImpactAudio.play((d / window.KM_TO_UNITS) * 1000, pan), this.uavImpactAudio, 'bus', p, 'abs')) this._playInterceptExplosionSound(p, true);
      };
      this._cruiseImpactListen = (e) => {
        const p = this._uavImpactPos.set(e.x, e.y, e.z), c = this.camera.position, d = c.distanceTo(p);
        if (!this.soundEnabled || this.timeScale === 0 || !this._ensureRocketAudio()) return;
        const m = this.camera.matrixWorld.elements;
        const pan = d > 1e-6 ? (0.6 * ((e.x - c.x) * m[0] + (e.y - c.y) * m[1] + (e.z - c.z) * m[2])) / d : 0;
        if (!this._playFollowed(() => this.cruiseImpactAudio.play((d / window.KM_TO_UNITS) * 1000, pan), this.cruiseImpactAudio, 'bus', p, 'abs')) this._playInterceptExplosionSound(p, true);
      };
      this._soundFollow = [];
      for (const name of ['_playInterceptExplosionSound', '_playMlrsLaunchSound', '_playBallisticIgnitionSound', '_playTamirLaunchSound']) {
        const play = this[name].bind(this);
        this[name] = (pos, ...rest) => this._playFollowed(() => play(pos, ...rest), this, 'audioOut', pos, 'rel');
      }
      this._ballisticImpactListen = (e) => {
        const p = this._uavImpactPos.set(e.x, e.y, e.z), c = this.camera.position, d = c.distanceTo(p);
        if (!this.soundEnabled || this.timeScale === 0 || !this._ensureRocketAudio()) return;
        const m = this.camera.matrixWorld.elements;
        const pan = d > 1e-6 ? (0.6 * ((e.x - c.x) * m[0] + (e.y - c.y) * m[1] + (e.z - c.z) * m[2])) / d : 0;
        if (!this._playFollowed(() => this.ballisticImpactAudio.play((d / window.KM_TO_UNITS) * 1000, pan), this.ballisticImpactAudio, 'bus', p, 'abs')) this._playInterceptExplosionSound(p, true);
      };
      this._stageImpactListen = (e) => {
        const p = this._uavImpactPos.set(e.x, e.y, e.z), c = this.camera.position, d = c.distanceTo(p);
        if (!this.soundEnabled || this.timeScale === 0 || !this._ensureRocketAudio()) return;
        const m = this.camera.matrixWorld.elements;
        const pan = d > 1e-6 ? (0.6 * ((e.x - c.x) * m[0] + (e.y - c.y) * m[1] + (e.z - c.z) * m[2])) / d : 0;
        this._playFollowed(() => this.stageImpactAudio.play((d / window.KM_TO_UNITS) * 1000, pan, e.loud), this.stageImpactAudio, 'bus', p, 'abs');
      };
      this._soundDistM = (e) => (this.camera.position.distanceTo(this._uavImpactPos.set(e.x, e.y, e.z)) / window.KM_TO_UNITS) * 1000;
      this._impactListen = (distM, at) => {
        if (this.soundEnabled && this.timeScale !== 0 && this._ensureRocketAudio()) {
          const air = this.interceptAudio, into = air && air.ctx === this.audioCtx && air.sampleIn;
          this.groundImpact.play(this.audioCtx, into ? this.audioOut : this._followSound(this.audioOut, at, 'abs'), distM,
            into ? { ctx: this.audioCtx, sampleIn: this._followSound(air.sampleIn, at, 'abs') } : null);
        }
      };
      this._buildClouds3D();
      this.clouds2 = new window.Clouds2(this.scene, HAZE_UNIFORMS, HAZE_COLOR_GLSL);
      this._loadRealCountryBorders();
      this._buildRangeRings();
      this.altitudeLabels = [];
      this._buildDomes();
      this._buildBatteryModels();
      this._buildBatteryMarkers();
      this.mlrsLaunchers = [];
      this.shahabLaunchers = { ballisticMid: [], ballisticSpace: [] };
      this.padLaunchers = { drone: [], cruise: [] };
      this._buildThreatLauncherMarkers();
      [this.batteryGroup, this.trailsGroup, this.israelPinnedGroup].forEach((g) => skipHiddenMatrices(g, 20));

      this.dragMode = null;
      this.lastMouse = { x: 0, y: 0 };
      this.keys = new Set();
      this.camCtl = this._loadCameraControls();
      this._camDir = new THREE.Vector3();
      this._bindEvents();
      this._resize();

      this._loop = this._loop.bind(this);
      requestAnimationFrame(this._loop);
    }

    _initThree() {
      // Телефон/планшет (класс ставит скрипт в <head> index.html). На ПК все ветки touchUi выключены.
      this.touchUi = document.documentElement.classList.contains('is-mobile');
      this.touchMode = 'orbit'; // один палец: 'orbit' — осмотр с места (по умолчанию), 'pan' двигает карту
      this._lookOn = false; // осмотр с места активен: позиция камеры прибита к _lookP
      this._lookP = new THREE.Vector3();
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        logarithmicDepthBuffer: true,
        powerPreference: 'high-performance'
      });
      this._pixelRatio = Math.min(window.devicePixelRatio || 1, this.touchUi ? 1.75 : 2);
      this.renderer.setPixelRatio(this._pixelRatio);
      this.renderer.setClearColor(0x040b15, 1);
      this.shaderWarm = new window.ShaderWarm(this.renderer); // шейдеры собираются параллельно и не замораживают страницу (shader-warm.js)

      this.scene = new THREE.Scene();

      this.camera = new THREE.PerspectiveCamera(48, 1, 0.00015, 14000);

      this.textureLoader = new THREE.TextureLoader();
      this.textureLoader.setCrossOrigin('anonymous');
      this.maxAnisotropy = Math.min(16, this.renderer.capabilities.getMaxAnisotropy());
      this.tileTexCache = new Map(); // LRU-кэш загруженных текстур тайлов (мгновенная прорисовка без повторного скачивания!)
      this._preloadingUrls = new Set();
      this._tileQueue = [];
      this._tileJobs = [];
      // Тайлы EOX Z11+ целиком из открытого моря: не показываем, под ними синяя вода нижних зумов
      this._seaOnlyTileUrls = new Set();
      this._tileInFlight = 0;
      this._maxTileConcurrent = this.touchUi ? 10 : 16;
      // 4800 текстур по 256 КБ не помещаются в память телефона: вкладка закрылась бы по нехватке памяти
      this._tileCacheMax = this.touchUi ? 420 : 4800;

      this.simGroup = new THREE.Group();
      this.spentStages = new window.SpentStageManager(this);
      this.solidPlume = new window.SolidPlumeManager(this, { U: HAZE_UNIFORMS, GLSL: HAZE_COLOR_GLSL }); // факел и дым твердотопливных ракет (solid-plume.js)
      this.scene.add(this.simGroup);

      // Отдельная группа для всех шлейфов (сохраняются на карте и после перехвата, управляются кнопкой «Шлейфы»)
      this.trailsGroup = new THREE.Group();
      this.trailsGroup.frustumCulled = false;
      this.trailsGroup.visible = this.showTrails;
      this.scene.add(this.trailsGroup);

      // Кинематографичное многослойное освещение для реалистичного PBR-объёма металла ракет, БПЛА и батарей ПВО
      const hemi = new THREE.HemisphereLight(0xdbeafe, 0x3b332a, 0.82);
      const sun = new THREE.DirectionalLight(0xfff5e4, 1.38);
      sun.position.copy(SUN_DIRECTION).multiplyScalar(400);
      this.sunLight = sun;
      const rim = new THREE.DirectionalLight(0x7dd3fc, 0.48);
      rim.position.set(-SUN_DIRECTION.x * 300, 160, -SUN_DIRECTION.z * 300); // холодный отсвет неба с теневой стороны
      this.scene.add(hemi, sun, rim);
    }

    // Реалистичная видимая атмосфера в масштабе 1:1 (R_earth = 6371 км, линия Кармана = 100 км)
    // Однопроходный BackSide-шейдер (Rayleigh scattering + Fresnel limb glow + солнечное рассеяние, depthWrite: false)
    _buildAtmosphere() {
      const kmToU = window.KM_TO_UNITS || 0.25;
      const earthRadius = 6371 * kmToU; // 1592.75 ед. мира
      const atmoHeight = 105 * kmToU;   // 26.25 ед. мира (0..100 км + мягкий край)
      const outerRadius = earthRadius + atmoHeight;

      this.atmoEarthRadius = earthRadius;
      this.atmoOuterRadius = outerRadius;

      const geo = new THREE.SphereGeometry(1, 48, 32);
      const uniforms = {
        uHazeOn: HAZE_UNIFORMS.uHazeOn,
        uHazeInCloud: HAZE_UNIFORMS.uHazeInCloud,
        uHazeSunDir: HAZE_UNIFORMS.uHazeSunDir,
        uSphereCenter: { value: new THREE.Vector3(0, -earthRadius, 0) },
        uEarthRadius: { value: earthRadius },
        uOuterRadius: { value: outerRadius },
        uKmToUnits: { value: kmToU },
        uSunDir: HAZE_UNIFORMS.uHazeSunDir,
        uCamDist: { value: 280.0 }
      };

      const vertexShader = `
        varying vec3 vWorldPos;
        void main() {
          // Купол вокруг камеры; границу 105 км шейдер считает сам. У сферы из граней камера на ~100 км
          // проходила сквозь грани, и над горизонтом появлялась серая полоса с изломом
          vWorldPos = cameraPosition + position;
          gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position * 100.0, 1.0);
        }
      `;

      const fragmentShader = `
        precision highp float;
        uniform vec3 uSphereCenter;
        uniform float uEarthRadius;
        uniform float uOuterRadius;
        uniform float uKmToUnits;
        uniform float uHazeOn;
        uniform float uHazeInCloud;
        uniform vec3 uHazeSunDir;
        ${HAZE_COLOR_GLSL}
        uniform vec3 uSunDir;
        uniform float uCamDist;
        varying vec3 vWorldPos;

        vec2 raySphere(vec3 ro, vec3 rd, vec3 center, float r) {
          vec3 oc = ro - center;
          float b = dot(oc, rd);
          // Расстояние луча от центра Земли, а не разность квадратов: числа порядка 2,5 млн в float давали
          // ошибку в километры, и у касательных лучей над горизонтом выходили ступеньки
          float miss = length(oc - rd * b);
          float h = (r - miss) * (r + miss);
          if (h < 0.0) return vec2(1e6, -1e6);
          h = sqrt(h);
          return vec2(-b - h, -b + h);
        }

        void main() {
          vec3 ro = cameraPosition;
          vec3 rd = normalize(vWorldPos - ro);

          vec2 hitAtmo = raySphere(ro, rd, uSphereCenter, uOuterRadius);
          if (hitAtmo.y <= 0.0) discard;

          float tStart = max(0.0, hitAtmo.x);
          float tEnd = hitAtmo.y;

          vec2 hitEarth = raySphere(ro, rd, uSphereCenter, uEarthRadius);
          // Доля «луч упёрся в землю», 0…1. Раньше это был переключатель да/нет, и на его границе у горизонта
          // с большой высоты стоял резкий шов: яркая тонкая линия над полосой темнее
          float ground = 0.0;
          if (hitEarth.x > 0.0 && hitEarth.x < tEnd) {
            // насколько глубоко под поверхность уходит луч, км: у самого края Земли переход мягкий
            float miss = length((ro - uSphereCenter) - rd * dot(ro - uSphereCenter, rd));
            ground = smoothstep(0.0, 14.0, (uEarthRadius - miss) / uKmToUnits);
            tEnd = mix(tEnd, hitEarth.x, ground);
          }
          if (rd.y < 0.0 && ro.y > 0.0) {
            float tPlane = -ro.y / rd.y;
            if (tPlane > 0.0 && tPlane < tEnd) {
              float k = smoothstep(0.0, 0.05, -rd.y) * smoothstep(0.0, 0.5, 1.0 - tPlane / tEnd); // и плоскость карты вступает плавно
              tEnd = mix(tEnd, tPlane, k);
              ground = max(ground, k);
            }
          }

          float segLen = max(0.0, tEnd - tStart);
          if (segLen <= 0.001) discard;

          // 0–15 км тропосфера → 15–50 км стратосфера → 50–100 км мезосфера до линии Кармана → >100 км чистый космос
          const int STEPS = 18; // при шести выборках слой у горизонта ложился неровными полосами
          float dt = segLen / float(STEPS);
          vec3 accumColor = vec3(0.0);
          float accumAlpha = 0.0;

          vec3 colTropo = vec3(0.56, 0.82, 1.00);
          vec3 colStrato = vec3(0.16, 0.52, 0.98);
          vec3 colMeso = vec3(0.04, 0.14, 0.48);

          for (int i = 0; i < STEPS; i++) {
            float t = tStart + (float(i) + 0.5) * dt;
            vec3 p = ro + rd * t;
            float hSphere = (length(p - uSphereCenter) - uEarthRadius) / uKmToUnits;
            float hKm = max(0.0, max(hSphere, p.y / uKmToUnits));
            if (hKm >= 100.0) continue;

            float karmanCut = smoothstep(100.0, 82.0, hKm);
            float density = (exp(-hKm / 10.5) * 0.72 + exp(-hKm / 30.0) * 0.28) * karmanCut;

            vec3 layerCol = mix(colTropo, colStrato, smoothstep(6.0, 32.0, hKm));
            layerCol = mix(layerCol, colMeso, smoothstep(42.0, 88.0, hKm));

            float stepOpt = density * (dt / uKmToUnits) * 0.0038;
            accumColor += layerCol * stepOpt;
            accumAlpha += stepOpt;
          }

          float horizonFactor = pow(1.0 - abs(rd.y), 2.8);
          float sunAlign = 0.90 + 0.14 * clamp(dot(rd, uSunDir) * 0.5 + 0.5, 0.0, 1.0);
          float rayleighPhase = 0.85 + 0.25 * pow(max(0.0, dot(rd, uSunDir)), 2.0);
          float camAltKm = max(0.0, ro.y / uKmToUnits);

          // Внутри тропосферы (вблизи земли) небо над головой — яркое светлое дневное голубое небо без тёмной полосы на горизонте!
          float inGroundSky = (1.0 - smoothstep(10.0, 68.0, camAltKm)) * smoothstep(-0.22, 0.02, rd.y);
          float up = clamp(rd.y, 0.0, 1.0);
          vec3 daySkyCol = mix(vec3(0.54, 0.73, 0.94), vec3(0.24, 0.50, 0.86), smoothstep(0.01, 0.20, up)); // горизонт → голубой
          daySkyCol = mix(daySkyCol, vec3(0.04, 0.17, 0.47), smoothstep(0.10, 0.85, up)) * sunAlign;           // → синий зенит
          // С высотой небо темнеет через густо-синий, а не через серый; у горизонта оно светлее
          float deep = smoothstep(9.0, 45.0, camAltKm);
          float eSky = max(rd.y + hazeHorizon(camAltKm), 0.0);
          vec3 deepCol = mix(vec3(0.015, 0.06, 0.20), vec3(0.16, 0.42, 0.88), exp(-eSky / mix(0.30, 0.07, deep)));
          daySkyCol = mix(daySkyCol, deepCol, deep);
          float groundAtten = mix(0.85 + 0.55 * horizonFactor, mix(0.08, 0.24, horizonFactor), ground);
          vec3 limbCol = accumColor * sunAlign * rayleighPhase * groundAtten;
          limbCol = 1.0 - exp(-limbCol * 1.45);

          // У земли слой рассеяния не должен выбеливать небо поверх градиента
          vec3 finalCol = mix(mix(max(limbCol, daySkyCol * inGroundSky * 0.92), daySkyCol, inGroundSky), limbCol, ground);
          float limbAlpha = clamp(accumAlpha * groundAtten * 1.25, 0.0, 0.88);
          float alpha = mix(max(limbAlpha, inGroundSky * 0.92), limbAlpha, ground);

          // Слой дымки у земли: полоса у горизонта ровно того же цвета, в который уходят дальние горы.
          // Чем выше камера, тем тоньше полоса; из космоса остаётся обычный край атмосферы
          float hazeUp = smoothstep(3.0, 14.0, camAltKm);
          float hazeTop = mix(mix(0.15, 0.08, smoothstep(2.0, 12.0, camAltKm)), 0.03, smoothstep(8.0, 28.0, camAltKm));
          float hazeBand = (1.0 - smoothstep(mix(0.008, 0.0, hazeUp), hazeTop, rd.y + hazeHorizon(camAltKm))) * uHazeOn * (1.0 - smoothstep(22.0, 55.0, camAltKm));
          // край полосы на большой высоте синеет, а не сереет на фоне чёрного неба
          finalCol = mix(finalCol, mix(vec3(0.14, 0.38, 0.85), hazeAirColor(rd, uHazeSunDir), mix(1.0, hazeBand, smoothstep(10.0, 25.0, camAltKm))), hazeBand);
          alpha = mix(alpha, 1.0, hazeBand);
          // Внутри облака его туман закрывает и небо
          finalCol = mix(finalCol, vec3(0.90, 0.92, 0.95), uHazeInCloud);
          alpha = mix(alpha, 1.0, uHazeInCloud);

          if (alpha < 0.002) discard;
          // мелкий шум в полтона разбивает ступени цвета на плавном переходе к космосу
          float grain = (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
          gl_FragColor = vec4(finalCol + grain / max(alpha, 0.25), alpha);
        }
      `;

      const mat = new THREE.ShaderMaterial({
        uniforms,
        vertexShader,
        fragmentShader,
        side: THREE.BackSide,
        transparent: true,
        blending: THREE.NormalBlending,
        depthWrite: false,
        depthTest: false
      });

      this.atmosphereUniforms = uniforms;
      this.atmosphereMesh = new THREE.Mesh(geo, mat);
      this.atmosphereMesh.position.set(0, -earthRadius, 0);
      this.atmosphereMesh.frustumCulled = false;
      // Рисуем небо и атмосферу СТРОГО ДО тайлов карты (-9..-7), чтобы горы перекрывали небо без просветов и белого засвета!
      this.atmosphereMesh.renderOrder = -9.5;
      this.atmosphereMesh.visible = this.showAtmosphere;
      this.scene.add(this.atmosphereMesh);

      this._buildLimb();
      this._buildSun();
    }

    // Солнце: яркий диск и мягкий ореол. Рисуется сразу после неба, до карты: горы, облака и ракеты его закрывают,
    // а за краем Земли оно гаснет
    _buildSun() {
      const c = VISUAL_ATMOSPHERE_CONFIG.sun;
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uSunDirection: HAZE_UNIFORMS.uHazeSunDir,
          uCamAltKm: HAZE_UNIFORMS.uHazeCamAltKm,
          uInCloud: HAZE_UNIFORMS.uHazeInCloud
        },
        vertexShader: `
          uniform vec3 uSunDirection;
          varying vec3 vRd;
          void main() {
            vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), uSunDirection));
            vec3 up = cross(uSunDirection, right);
            vRd = uSunDirection + (right * position.x + up * position.y) * 0.62;
            gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRd * 100.0, 1.0);
          }`,
        fragmentShader: `
          precision highp float;
          uniform vec3 uSunDirection;
          uniform float uCamAltKm, uInCloud;
          varying vec3 vRd;
          ${HAZE_COLOR_GLSL}
          void main() {
            vec3 rd = normalize(vRd);
            float a = degrees(acos(clamp(dot(rd, uSunDirection), -1.0, 1.0)));
            float space = smoothstep(20.0, 90.0, uCamAltKm);
            float disc = 1.0 - smoothstep(${glslNum(c.discDeg)} * 0.8, ${glslNum(c.discDeg)} * 1.25, a);
            // В воздухе ореол широкий и мягкий, в космосе почти только сам диск
            float halo = 0.60 * exp(-max(a - 0.5, 0.0) / 0.55) + mix(0.22, 0.10, space) * exp(-a / 2.0) + mix(0.06, 0.0, space) * exp(-a / 9.0);
            halo *= ${glslNum(c.haloIntensity)} * (1.0 - smoothstep(18.0, 30.0, a));
            // Планета закрывает солнце
            float horizon = rd.y + hazeHorizon(uCamAltKm);
            float vis = smoothstep(-0.002, 0.004, horizon) * (1.0 - uInCloud);
            // Свет замещает синеву неба, а не складывается с ней: ореол тёплый, а не бирюзовый
            float k = clamp(disc + halo * 1.15, 0.0, 1.0) * vis;
            if (k < 0.004) discard;
            gl_FragColor = vec4(min(mix(vec3(1.0, 0.92, 0.74), vec3(1.0, 0.985, 0.93), clamp(disc + halo, 0.0, 1.0)), 1.0) * k, k);
          }`,
        side: THREE.DoubleSide,
        transparent: true,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        depthWrite: false,
        depthTest: false
      });
      const sun = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
      sun.frustumCulled = false;
      sun.renderOrder = -9.45; // после неба, до карты
      sun.visible = this.showAtmosphere;
      this.scene.add(sun);
      this.sunMesh = sun;
    }

    // Лимб: купол вокруг камеры, один вызов отрисовки, без шагов по лучу. Карта плоская, поэтому кромка считается
    // от линии hazeHorizon: угол над ней переводится в километры высоты луча над краем Земли
    _buildLimb() {
      const uniforms = {
        uSunDirection: HAZE_UNIFORMS.uHazeSunDir,
        uCamAltKm: HAZE_UNIFORMS.uHazeCamAltKm,
        uThick: { value: 0 }, uLine: { value: 0 }, uFresnel: { value: 0 }, uIntensity: { value: 0 },
        uAlt: { value: new THREE.Vector2() },
        uDay: { value: new THREE.Vector3() }, uTwilight: { value: new THREE.Vector3() }, uNight: { value: new THREE.Vector3() }
      };
      const mat = new THREE.ShaderMaterial({
        uniforms,
        vertexShader: `
          varying vec3 vRd;
          void main() {
            vRd = position;
            gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position * 100.0, 1.0);
          }`,
        fragmentShader: `
          precision highp float;
          uniform float uCamAltKm, uThick, uLine, uFresnel, uIntensity;
          uniform vec2 uAlt;
          uniform vec3 uSunDirection, uDay, uTwilight, uNight;
          varying vec3 vRd;
          ${HAZE_COLOR_GLSL}
          void main() {
            vec3 rd = normalize(vRd);
            float grow = smoothstep(uAlt.x, uAlt.y, uCamAltKm);
            // Касательный край: максимум на горизонте, к центру диска и к зениту — ноль
            float e = rd.y + hazeHorizon(uCamAltKm); // угол над краем Земли
            float fresnel = pow(max(1.0 - abs(e), 0.0), uFresnel) * smoothstep(-0.20, -0.03, e);
            float k = grow * fresnel * uIntensity;
            if (k < 0.002) discard;
            // Высота луча над краем Земли, км
            float horKm = sqrt(12742.0 * uCamAltKm + uCamAltKm * uCamAltKm);
            float hKm = max(e, 0.0) * horKm;
            float line = exp(-hKm / uLine);
            float upper = exp(-hKm / uThick) * (1.0 - smoothstep(uThick * 2.0, uThick * 5.0, hKm));
            // Высота солнца в той точке горизонта, куда смотрит луч
            float c = 6371.0 / (6371.0 + uCamAltKm);
            vec2 az = rd.xz / max(length(rd.xz), 1e-4);
            float mu = dot(vec3(az.x * sqrt(1.0 - c * c), c, az.y * sqrt(1.0 - c * c)), uSunDirection);
            float day = smoothstep(-0.10, 0.22, mu);
            float twi = exp(-pow((mu + 0.01) / 0.11, 2.0));
            float toSun = 0.35 + 0.65 * smoothstep(-0.4, 0.8, dot(az, uSunDirection.xz) / max(length(uSunDirection.xz), 1e-4));
            // День: светлая линия цвета дымки, выше насыщенный синий
            vec3 col = day * mix(uDay * upper, hazeAirColor(rd, uSunDirection), line);
            // Закат: тонкая янтарная полоса у самого низа, над ней синева
            col = mix(col, uTwilight * exp(-hKm / (uLine * 1.6)) + uDay * 0.45 * upper * (1.0 - line), twi * toSun);
            // Ночь: едва заметный тёмно-синий ореол
            col += uNight * upper * (1.0 - day) * (1.0 - twi);
            // К солнцу кромка ярче и чуть теплее, от солнца глубже синяя и слабее
            float sunSide = smoothstep(-0.9, 0.95, dot(az, uSunDirection.xz) / max(length(uSunDirection.xz), 1e-4));
            vec3 sunTint = mix(vec3(0.34, 0.50, 0.82), vec3(1.22, 1.14, 1.04), sunSide);
            col *= mix(vec3(1.0), sunTint, ${glslNum(VISUAL_ATMOSPHERE_CONFIG.limb.limbSunInfluence)});
            // тусклый плавный переход к космосу в 8 битах ложился ступеньками: разбиваем их мелким шумом
            gl_FragColor = vec4(max(col * k + (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0 * 1.6, 0.0), 1.0);
          }`,
        side: THREE.BackSide,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false
      });
      const limb = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), mat);
      limb.frustumCulled = false;
      limb.renderOrder = -9.6; // до неба, карты, облаков, ракет и шлейфов: ничего не перекрывает
      limb.visible = this.showAtmosphere;
      // Мягкий шов «земля — космос»: тонкая вуаль по горизонту рисуется поверх карты и облаков и растворяет
      // резкую кромку. Дочерняя лимбу, поэтому выключается вместе с атмосферой
      const seam = new THREE.Mesh(limb.geometry, new THREE.ShaderMaterial({
        uniforms: { uSunDirection: uniforms.uSunDirection, uCamAltKm: uniforms.uCamAltKm, uDay: uniforms.uDay, uInCloud: HAZE_UNIFORMS.uHazeInCloud },
        vertexShader: mat.vertexShader,
        fragmentShader: `
          precision highp float;
          uniform float uCamAltKm, uInCloud;
          uniform vec3 uSunDirection, uDay;
          varying vec3 vRd;
          ${HAZE_COLOR_GLSL}
          void main() {
            vec3 rd = normalize(vRd);
            float e = rd.y + hazeHorizon(uCamAltKm);
            float x = e / (e < 0.0 ? 0.016 : 0.024);
            float k = 0.92 * exp(-x * x) * smoothstep(12.0, 40.0, uCamAltKm) * (1.0 - uInCloud);
            if (k < 0.004) discard;
            vec3 col = mix(hazeAirColor(rd, uSunDirection), uDay * 0.9, smoothstep(-0.006, 0.030, e));
            gl_FragColor = vec4(col + (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0 / max(k, 0.25), k);
          }`,
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        depthTest: false
      }));
      seam.frustumCulled = false;
      seam.renderOrder = 15.5; // после облаков, до установок, ракет и меток
      limb.add(seam);
      this.scene.add(limb);
      this.limbMesh = limb;
      this.setLimbConfig();
    }

    setLimbConfig(patch) {
      const c = Object.assign(LIMB_CONFIG, patch);
      const u = this.limbMesh.material.uniforms;
      u.uThick.value = c.thicknessKm;
      u.uLine.value = c.lineKm;
      u.uFresnel.value = c.fresnelPower;
      u.uIntensity.value = c.intensity;
      u.uAlt.value.set(c.startAltKm, c.fullAltKm);
      u.uDay.value.fromArray(c.dayColor);
      u.uTwilight.value.fromArray(c.twilightColor);
      u.uNight.value.fromArray(c.nightColor);
      return c;
    }

    setShowAtmosphere(val) {
      this.showAtmosphere = !!val;
      if (this.atmosphereMesh) {
        this.atmosphereMesh.visible = this.showAtmosphere;
        this.limbMesh.visible = this.showAtmosphere;
        this.sunMesh.visible = this.showAtmosphere;
      }
    }

    setShowHaze(val) {
      this.showHaze = !!val;
      HAZE_UNIFORMS.uHazeOn.value = this.showHaze ? 1 : 0;
    }

    // Облачность в процентах: 80 — обычная, 100 — максимум, 0 — ясно. Облака перестраиваются за несколько кадров.
    setCloudAmount(pct) {
      const a = Math.max(0, Math.min(100, Number(pct) || 0)) / 100;
      if (a === this.cloudAmount) return;
      this.cloudAmount = a;
      this.cloudBias.value = a <= 0 ? -9 : (a - 0.8) * 0.85;
      if (!this.cloudChunks) return;
      for (const ch of this.cloudChunks) {
        this.cloudsGroup.remove(ch.mesh);
        ch.mesh.geometry.dispose();
      }
      this.cloudChunks = [];
      this._cloudJob = this._spawnClouds(this._cloudRect);
    }

    setShowClouds2(val) {
      this.showClouds2 = !!val;
    }

    setShowClouds(val) {
      this.showClouds = !!val;
      if (this.cloudsGroup) {
        this.cloudsGroup.visible = this.showClouds;
      }
    }

    // Генерация реалистичной hi-res текстуры пышного кучевого облака (многослойный fBm-шум + верхний свет + мягкая объёмная тень снизу)
    // Атлас облаков 4×4, рисунки новые при каждом входе: 0–7 кучевые (у каждого свой силуэт), 8–11 слоистые, 12–15 перистые
    _makeCloudAtlas() {
      const S = this.touchUi ? 128 : 224;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = S * 4;
      const ctx = canvas.getContext('2d');
      const seed = (Math.random() * 1e6) | 0;
      const hash = (ix, iy) => {
        let n = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
        n = Math.imul(n ^ (n >>> 13), 1274126177);
        return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
      };
      const vnoise = (x, y) => {
        const ix = Math.floor(x), iy = Math.floor(y);
        const fx = x - ix, fy = y - iy;
        const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
        const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
        return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
      };
      const fbm = (x, y, oct) => {
        let v = 0, amp = 0.5, sum = 0;
        for (let o = 0; o < oct; o++) {
          v += vnoise(x, y) * amp;
          sum += amp;
          x = x * 2.04 + 5.3;
          y = y * 2.04 + 1.7;
          amp *= 0.5;
        }
        return v / sum;
      };
      const clamp = (v) => Math.max(0, Math.min(1, v));
      const smooth = (a, b, v) => {
        const t = clamp((v - a) / (b - a));
        return t * t * (3 - 2 * t);
      };
      const rnd = Math.random;
      for (let k = 0; k < 16; k++) {
        const img = ctx.createImageData(S, S);
        // Кучевое: те же мягкие «пушистые доли», что у первых облаков симулятора, но у каждого рисунка своя раскладка
        const lobes = [];
        if (k < 8) {
          const wide = 1.0 + rnd() * 0.3; // широкая пологая масса, а не круглый купол
          const tall = 0.45 + rnd() * 0.35; // приплюснутое
          const lobe = (cx, cy, rx, ry) => lobes.push({ cx: 0.5 + (cx - 0.5) * wide, cy: 0.58 - (0.58 - cy) * tall, rx: rx * wide, ry: ry * (0.75 + 0.3 * tall) });
          const j = (a) => (rnd() - 0.5) * a;
          lobe(0.5 + j(0.06), 0.52, 0.37, 0.26);
          lobe(0.37 + j(0.08), 0.56, 0.27 + j(0.06), 0.20);
          lobe(0.64 + j(0.08), 0.55, 0.27 + j(0.06), 0.20);
          lobe(0.45 + j(0.14), 0.42 + j(0.06), 0.25 + j(0.06), 0.22 + j(0.04));
          lobe(0.56 + j(0.14), 0.43 + j(0.06), 0.23 + j(0.06), 0.21 + j(0.04));
        }
        const ox = k * 17.3;
        const oy = k * 9.1;
        const dens = new Float32Array(S * S);
        if (k < 8) {
          for (let py = 0; py < S; py++) {
            for (let px = 0; px < S; px++) {
              const x = (px + 0.5) / S;
              const y = (py + 0.5) / S;
              const wx = x + (fbm(x * 6 + ox + 70, y * 6 + oy, 4) - 0.5) * 0.17;
              const wy = y + (fbm(x * 6 + ox, y * 6 + oy + 70, 4) - 0.5) * 0.14;
              let shape = 0;
              for (const b of lobes) {
                const dx = (wx - b.cx) / b.rx;
                const dy = (wy - b.cy) / b.ry;
                const q = Math.max(0, 1 - dx * dx - dy * dy);
                shape = shape + q * q * (1 - shape * 0.75);
              }
              shape = Math.min(1, shape);
              if (shape <= 0) continue;
              const n = fbm(x * 5.2 + ox, y * 5.2 + oy, 5);
              const detail = fbm(x * 11.5 + ox + 40, y * 11.5 + oy, 5);
              const cauli = fbm(x * 26 + ox + 13, y * 26 + oy, 3); // мелкие клубки на освещённых вершинах
              const top = smooth(0.62, 0.3, y);
              dens[py * S + px] = shape * (0.58 + n * 0.72) + (shape > 0.04 ? ((detail - 0.5) * 0.22 + (cauli - 0.5) * 0.30 * top) * shape : 0);
            }
          }
        }
        // Солнце сверху-слева: чем больше облака на пути луча, тем глубже тень
        const sunX = -0.33 * S, sunY = -0.94 * S;
        const occl = (px, py) => {
          let sum = 0;
          for (let t = 1; t <= 7; t++) {
            const qx = Math.round(px + sunX * 0.022 * t);
            const qy = Math.round(py + sunY * 0.022 * t);
            if (qx < 0 || qy < 0 || qx >= S || qy >= S) break;
            sum += Math.max(0, dens[qy * S + qx] - 0.1);
          }
          return sum;
        };
        for (let py = 0; py < S; py++) {
          for (let px = 0; px < S; px++) {
            const x = (px + 0.5) / S;
            const y = (py + 0.5) / S;
            let a = 0;
            let light = 1;
            const rim = smooth(0, 0.09, Math.min(x, y, 1 - x, 1 - y));
            if (k < 8) {
              const raw = dens[py * S + px];
              // Край размыт и изъеден шумом: соседние облачка перетекают друг в друга без видимых границ
              const wisp = fbm(x * 9 + ox + 31, y * 9 + oy + 17, 4);
              const soft = raw - (1 - smooth(0.25, 0.9, raw)) * (wisp - 0.35) * 0.5;
              if (soft > 0.05) {
                a = Math.pow(smooth(0.05, 0.95, soft), 1.25) * 0.94;
                const sun = Math.exp(-occl(px, py) * 0.17);
                // Освещённые вершины почти белые, основание в собственной тени, по краю свет просвечивает
                light = clamp(0.40 + 0.60 * sun * (0.78 + 0.22 * smooth(0.78, 0.3, y)) + (1 - a) * 0.25);
              }
            } else if (k < 12) {
              // Слоистое: широкая ровная пелена с мягкими волнами
              const dx = (x - 0.5) / 0.48;
              const dy = (y - 0.5) / 0.40;
              const n = fbm(x * 5 + ox, y * 5.5 + oy, 5);
              a = smooth(0.05, 0.85, (1 - dx * dx - dy * dy) * 1.1 + (n - 0.5) * 2.2) * 0.92;
              light = clamp(0.74 + (n - 0.5) * 0.9 + (0.5 - y) * 0.3);
            } else {
              // Перистое: тонкие волокна, вытянутые и чуть изогнутые ветром
              const bend = (fbm(x * 1.6 + ox, oy, 2) - 0.5) * 0.5;
              const yy = y + bend;
              const fiber = fbm(x * 2.4 + ox, yy * 26 + oy, 4);
              const patch = fbm(x * 2.2 + ox + 9, yy * 4 + oy, 3);
              const dx = (x - 0.5) / 0.5;
              const dy = (y - 0.5) / 0.46;
              a = clamp((fiber - 0.40) * 2.1) * smooth(0.36, 0.66, patch) * clamp(1.25 * (1 - dx * dx - dy * dy));
            }
            const o = (py * S + px) * 4;
            img.data[o] = img.data[o + 1] = img.data[o + 2] = 255 * light; // цвет задаёт шейдер: солнце и тень
            img.data[o + 3] = 255 * a * rim;
          }
        }
        ctx.putImageData(img, (k & 3) * S, (k >> 2) * S);
      }
      return canvas;
    }

    // Генерация реалистичной военной текстуры поверхности ракет и ПВО (зерно краски, тонкие линии панелей, заклёпки, лёгкий нагар/патина)
    _makeMilitarySurfaceTexture(baseHex, style = 'missile') {
      if (!this._milTexCache) this._milTexCache = {};
      const key = `${style}:${baseHex}`;
      if (this._milTexCache[key]) return this._milTexCache[key];

      const size = 256;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      const col = new THREE.Color(baseHex);
      const r0 = Math.round(col.r * 255);
      const g0 = Math.round(col.g * 255);
      const b0 = Math.round(col.b * 255);

      ctx.fillStyle = `rgb(${r0},${g0},${b0})`;
      ctx.fillRect(0, 0, size, size);

      // Мелкозернистая фактура крашеного авиационного металла / матовой военной брони
      const img = ctx.getImageData(0, 0, size, size);
      const d = img.data;
      let seed = (baseHex ^ (style === 'armor' ? 0x51a7 : 0x9e37)) >>> 0;
      const rnd = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      const grainAmp = style === 'armor' ? 16 : 10;
      for (let y = 0; y < size; y++) {
        // Лёгкий термический/пылевой градиент к нижней/хвостовой кромке
        const tailDark = style === 'missile' ? Math.pow(y / size, 2.2) * 24 : Math.pow(y / size, 1.8) * 18;
        for (let x = 0; x < size; x++) {
          const n = (rnd() - 0.5) * grainAmp;
          const idx = (y * size + x) * 4;
          d[idx] = Math.max(0, Math.min(255, Math.round(r0 + n - tailDark)));
          d[idx + 1] = Math.max(0, Math.min(255, Math.round(g0 + n - tailDark)));
          d[idx + 2] = Math.max(0, Math.min(255, Math.round(b0 + n - tailDark * 0.92)));
          d[idx + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);

      // Тонкая расшивка алюминиевых/броневых панелей и микро-заклёпки
      ctx.strokeStyle = 'rgba(12, 18, 26, 0.24)';
      ctx.lineWidth = 1;
      const rows = style === 'armor' ? [48, 128, 204] : [42, 98, 156, 212];
      rows.forEach((ry) => {
        ctx.beginPath();
        ctx.moveTo(0, ry + 0.5);
        ctx.lineTo(size, ry + 0.5);
        ctx.stroke();
        // Едва заметная светлая фаска вдоль шва + микро-заклёпки
        ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.fillRect(0, ry + 1.5, size, 1);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.30)';
        for (let rx = 8; rx < size; rx += 16) {
          ctx.fillRect(rx, ry - 3, 2, 2);
          ctx.fillRect(rx, ry + 3, 2, 2);
        }
      });

      const cols = style === 'armor' ? [64, 192] : [85, 170];
      cols.forEach((cx) => {
        ctx.beginPath();
        ctx.moveTo(cx + 0.5, 0);
        ctx.lineTo(cx + 0.5, size);
        ctx.stroke();
      });

      // Тонкие технологические лючки на корпусе
      if (style === 'armor') {
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.28)';
        ctx.strokeRect(20.5, 64.5, 32, 46);
        ctx.strokeRect(142.5, 144.5, 38, 44);
      } else {
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.22)';
        ctx.strokeRect(26.5, 108.5, 22, 18);
        ctx.strokeRect(190.5, 166.5, 26, 20);
      }

      const tex = new THREE.CanvasTexture(canvas);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = this.maxAnisotropy || 8;
      tex.needsUpdate = true;
      this._milTexCache[key] = tex;
      return tex;
    }

    // Гладкая матовая композитная текстура без полос и стыков (для монолитного корпуса Arrow-3 v5)
    _makeSmoothCompositeTexture(baseHex) {
      if (!this._milTexCache) this._milTexCache = {};
      const key = `smooth:${baseHex}`;
      if (this._milTexCache[key]) return this._milTexCache[key];
      const size = 256;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      const col = new THREE.Color(baseHex);
      const r0 = Math.round(col.r * 255), g0 = Math.round(col.g * 255), b0 = Math.round(col.b * 255);
      const img = ctx.createImageData(size, size);
      const d = img.data;
      let seed = (baseHex ^ 0x6d2b79f5) >>> 0;
      const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const n = (rnd() - 0.5) * 9;
          const idx = (y * size + x) * 4;
          d[idx] = Math.max(0, Math.min(255, Math.round(r0 + n)));
          d[idx + 1] = Math.max(0, Math.min(255, Math.round(g0 + n)));
          d[idx + 2] = Math.max(0, Math.min(255, Math.round(b0 + n)));
          d[idx + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      const tex = new THREE.CanvasTexture(canvas);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      this._milTexCache[key] = tex;
      return tex;
    }

    // Фирменная ливрея 1-й ступени Arrow-2 v7 (вертикальная надпись «a r r o w», спираль IAI, «IAI · MLM», нижний порт)
    _makeArrow2BoosterTexture() {
      if (!this._milTexCache) this._milTexCache = {};
      if (this._milTexCache['arrow2:booster']) return this._milTexCache['arrow2:booster'];
      const w = 512, h = 512;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#e5e7e9';
      ctx.fillRect(0, 0, w, h);
      let seed = 0x51a79e37;
      const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
      const img = ctx.getImageData(0, 0, w, h);
      const d = img.data;
      for (let y = 0; y < h; y++) {
        const soot = Math.pow(y / h, 2.6) * 14;
        for (let x = 0; x < w; x++) {
          const n = (rnd() - 0.5) * 7;
          const idx = (y * w + x) * 4;
          d[idx] = Math.max(0, Math.min(255, Math.round(229 + n - soot)));
          d[idx + 1] = Math.max(0, Math.min(255, Math.round(231 + n - soot)));
          d[idx + 2] = Math.max(0, Math.min(255, Math.round(233 + n - soot)));
          d[idx + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      ctx.strokeStyle = 'rgba(25, 32, 42, 0.16)';
      ctx.lineWidth = 1;
      for (const ry of [64, 152, 248, 344, 436]) {
        ctx.beginPath(); ctx.moveTo(0, ry + 0.5); ctx.lineTo(w, ry + 0.5); ctx.stroke();
        ctx.fillStyle = 'rgba(25, 32, 42, 0.20)';
        for (let rx = 10; rx < w; rx += 18) {
          ctx.fillRect(rx, ry - 3, 2, 2);
          ctx.fillRect(rx, ry + 3, 2, 2);
        }
      }
      for (const cx of [128, 384]) {
        ctx.save();
        ctx.translate(cx, 88);
        ctx.strokeStyle = '#1d2d44';
        ctx.lineWidth = 5;
        ctx.beginPath(); ctx.arc(0, 0, 18, 0.2, Math.PI * 1.65); ctx.stroke();
        ctx.fillStyle = '#1d2d44';
        ctx.beginPath(); ctx.arc(0, 0, 7, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        ctx.fillStyle = '#24344c';
        ctx.font = 'bold 13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('IAI · MLM', cx, 132);
        ctx.fillStyle = '#182436';
        ctx.font = 'italic 900 34px sans-serif';
        ['a', 'r', 'r', 'o', 'w'].forEach((ch, idx) => ctx.fillText(ch, cx, 198 + idx * 46));
        ctx.fillStyle = '#22262b';
        ctx.beginPath(); ctx.arc(cx, 442, 13, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#6b7280';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      const tex = new THREE.CanvasTexture(canvas);
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      this._milTexCache['arrow2:booster'] = tex;
      return tex;
    }

    // Кэшированный набор PBR-материалов и маркировок единой пусковой установки Arrow-2 / Arrow-3 v5
    _getArrowLauncherAssets() {
      if (this._arrowLauncherAssets) return this._arrowLauncherAssets;
      const makeWeatheredSandPBR = (baseHex, grime = 1.0) => {
        const S = 256;
        const diffC = document.createElement('canvas'); diffC.width = S; diffC.height = S;
        const dCtx = diffC.getContext('2d');
        const bumpC = document.createElement('canvas'); bumpC.width = S; bumpC.height = S;
        const bCtx = bumpC.getContext('2d');
        const col = new THREE.Color(baseHex);
        const r0 = Math.round(col.r * 255), g0 = Math.round(col.g * 255), b0 = Math.round(col.b * 255);
        const img = dCtx.createImageData(S, S), d = img.data;
        const bImg = bCtx.createImageData(S, S), bd = bImg.data;
        let seed = (baseHex ^ 0x9e37) >>> 0;
        const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
        for (let y = 0; y < S; y++) {
          const gradY = Math.pow(y / S, 1.9) * 18 * grime;
          for (let x = 0; x < S; x++) {
            const n = (rnd() - 0.5) * 16 * grime;
            const idx = (y * S + x) * 4;
            d[idx] = Math.max(0, Math.min(255, Math.round(r0 + n - gradY)));
            d[idx + 1] = Math.max(0, Math.min(255, Math.round(g0 + n - gradY)));
            d[idx + 2] = Math.max(0, Math.min(255, Math.round(b0 + n - gradY * 0.85)));
            d[idx + 3] = 255;
            const bv = Math.max(0, Math.min(255, Math.round(128 + n * 2.2)));
            bd[idx] = bd[idx + 1] = bd[idx + 2] = bv; bd[idx + 3] = 255;
          }
        }
        dCtx.putImageData(img, 0, 0); bCtx.putImageData(bImg, 0, 0);
        for (let i = 0; i < 40; i++) {
          dCtx.fillStyle = rnd() > 0.35 ? 'rgba(68, 52, 34, 0.10)' : 'rgba(248, 238, 214, 0.10)';
          dCtx.fillRect(rnd() * S, rnd() * S, 2 + rnd() * 4, 12 + rnd() * 38);
        }
        dCtx.strokeStyle = 'rgba(54, 42, 28, 0.22)'; bCtx.strokeStyle = '#505050';
        for (const py of [64, 128, 192]) {
          dCtx.beginPath(); dCtx.moveTo(0, py); dCtx.lineTo(S, py); dCtx.stroke();
          bCtx.beginPath(); bCtx.moveTo(0, py); bCtx.lineTo(S, py); bCtx.stroke();
        }
        const map = new THREE.CanvasTexture(diffC);
        const bumpMap = new THREE.CanvasTexture(bumpC);
        map.wrapS = map.wrapT = bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
        map.anisotropy = bumpMap.anisotropy = 4;
        return { map, bumpMap };
      };

      const makeTireTex = () => {
        const S = 128;
        const c = document.createElement('canvas'); c.width = S; c.height = S;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#242321'; ctx.fillRect(0, 0, S, S);
        for (let y = 0; y < S; y += 12) { ctx.fillStyle = '#3b362c'; ctx.fillRect(0, y, S, 4); }
        const tex = new THREE.CanvasTexture(c);
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(6, 2);
        return tex;
      };

      const makeCanTex = (serialCode) => {
        const W = 512, H = 1024, SX = 1.48;
        const TUBE_H = 6.50;
        const RIB_YS = [-2.68, -2.02, -1.24, -0.44, 0.38, 1.16, 1.94, 2.66];
        const y2c = (ly) => ((TUBE_H * 0.5 - ly) / TUBE_H) * H;
        const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
        const ctx = canvas.getContext('2d');
        const bg = ctx.createLinearGradient(0, 0, 0, H);
        bg.addColorStop(0.0, '#e3d0ab'); bg.addColorStop(0.5, '#d8c398'); bg.addColorStop(0.88, '#c6b083'); bg.addColorStop(1.0, '#aa9670');
        ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
        let seed = (serialCode.charCodeAt(2) * 9973) >>> 0;
        const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
        for (let i = 0; i < 3200; i++) {
          ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,246,224,0.11)' : 'rgba(78,60,36,0.11)';
          ctx.fillRect(rnd() * W, rnd() * H, 3, 3);
        }
        for (const ry of RIB_YS) {
          const py = y2c(ry);
          ctx.fillStyle = 'rgba(58, 45, 28, 0.24)'; ctx.fillRect(0, py + 3, W, 7);
          ctx.fillStyle = 'rgba(255, 248, 228, 0.18)'; ctx.fillRect(0, py - 6, W, 3);
        }
        ctx.fillStyle = 'rgba(20, 22, 26, 0.86)'; ctx.fillRect(0, y2c(-0.86) - 3, W, 5);
        const drawSwirl = (cx, cy, r) => {
          ctx.save(); ctx.translate(cx, cy); ctx.scale(SX, 1);
          ctx.strokeStyle = '#153673'; ctx.fillStyle = '#153673'; ctx.lineWidth = r * 0.24; ctx.lineCap = 'round';
          ctx.beginPath(); ctx.arc(0, 0, r * 0.85, 0.15, Math.PI * 1.62); ctx.stroke();
          ctx.lineWidth = r * 0.16; ctx.beginPath(); ctx.arc(r * 0.08, -r * 0.04, r * 0.45, 0.6, Math.PI * 1.9); ctx.stroke();
          ctx.beginPath(); ctx.arc(0, 0, r * 0.18, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
        };
        for (const uPos of [0.25, 0.75]) {
          const cx = uPos * W;
          drawSwirl(cx, y2c(1.60), 17);
          ctx.save(); ctx.translate(cx, y2c(1.36)); ctx.scale(SX, 1);
          ctx.fillStyle = '#153673'; ctx.font = 'bold 9px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('ARROW', 0, 0); ctx.restore();
          // Homa badge
          ctx.save(); ctx.translate(cx, y2c(0.92)); ctx.scale(SX, 1);
          ctx.fillStyle = '#ebe6d8'; ctx.strokeStyle = '#2d4b75'; ctx.lineWidth = 2;
          ctx.fillRect(-13, -17, 26, 34); ctx.strokeRect(-13, -17, 26, 34);
          ctx.fillStyle = '#1e427c'; ctx.fillRect(-9, 4, 18, 9);
          ctx.beginPath(); ctx.moveTo(0, -12); ctx.lineTo(7, 3); ctx.lineTo(-7, 3); ctx.closePath(); ctx.fill();
          ctx.restore();
          // IAF wings
          ctx.save(); ctx.translate(cx, y2c(0.58)); ctx.scale(SX, 1);
          ctx.fillStyle = '#22334f';
          for (const s of [-1, 1]) {
            ctx.beginPath(); ctx.moveTo(s * 4, -2); ctx.lineTo(s * 19, -10); ctx.lineTo(s * 16, 4); ctx.lineTo(s * 4, 4); ctx.closePath(); ctx.fill();
          }
          ctx.restore();
          // LOADED 3500 KG
          ctx.save(); ctx.translate(cx, y2c(-0.62)); ctx.scale(SX, 1); ctx.rotate(Math.PI / 2);
          ctx.fillStyle = 'rgba(20, 22, 26, 0.86)'; ctx.font = 'bold 10px monospace'; ctx.textAlign = 'center';
          ctx.fillText('LOADED', 0, -6); ctx.fillText('3500 KG', 0, 6); ctx.restore();
          // IAI MLM DIVISION
          drawSwirl(cx - 13, y2c(-1.58), 10);
          ctx.save(); ctx.translate(cx, y2c(-1.55)); ctx.scale(SX, 1);
          ctx.fillStyle = '#153673'; ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'left'; ctx.fillText('IAI', 2, 3);
          ctx.font = 'bold 8px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('MLM DIVISION', 0, 19); ctx.restore();
        }
        for (const cx of [W * 0.50, 7, W - 7]) {
          ctx.save(); ctx.translate(cx, y2c(2.30)); ctx.scale(SX, 1); ctx.rotate(-Math.PI / 2);
          ctx.fillStyle = 'rgba(22, 24, 28, 0.84)'; ctx.font = 'bold 13px monospace'; ctx.textAlign = 'center'; ctx.fillText(serialCode, 0, 4); ctx.restore();
        }
        const tex = new THREE.CanvasTexture(canvas); tex.anisotropy = 4; return tex;
      };

      const makeNumMat = (numStr) => {
        const c = document.createElement('canvas'); c.width = 128; c.height = 64;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#d5c097'; ctx.fillRect(0, 0, 128, 64);
        ctx.strokeStyle = 'rgba(64,52,36,0.45)'; ctx.lineWidth = 2; ctx.strokeRect(1, 1, 126, 62);
        ctx.save(); ctx.translate(66, 33); ctx.rotate(-Math.PI / 2);
        ctx.fillStyle = '#181a1e'; ctx.font = 'bold 40px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(numStr, 0, 0); ctx.restore();
        ctx.fillStyle = '#252930'; ctx.beginPath(); ctx.arc(20, 32, 7, 0, Math.PI * 2); ctx.fill();
        return new THREE.MeshStandardMaterial({ color: 0xffffff, map: new THREE.CanvasTexture(c), roughness: 0.64, metalness: 0.12, transparent: true, opacity: 1 });
      };

      const makeUnitMat = () => {
        const c = document.createElement('canvas'); c.width = 128; c.height = 128;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#d4bf96'; ctx.fillRect(0, 0, 128, 128);
        ctx.strokeStyle = 'rgba(62,48,30,0.42)'; ctx.lineWidth = 3; ctx.strokeRect(2, 2, 124, 124);
        ctx.fillStyle = '#15171b'; ctx.font = 'bold 48px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('122', 64, 60);
        ctx.font = 'bold 9px monospace'; ctx.fillText('MAX 35,000 KG', 64, 84); ctx.fillText('IDF · IAF ARROW', 64, 110);
        return new THREE.MeshStandardMaterial({ color: 0xffffff, map: new THREE.CanvasTexture(c), roughness: 0.70, metalness: 0.12, transparent: true, opacity: 1 });
      };

      const makeSerialMat = () => {
        const c = document.createElement('canvas'); c.width = 256; c.height = 64;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#d1bc93'; ctx.fillRect(0, 0, 256, 64);
        ctx.fillStyle = '#f0ede2'; ctx.fillRect(70, 11, 116, 31);
        ctx.strokeStyle = '#15171b'; ctx.lineWidth = 3; ctx.strokeRect(70, 11, 116, 31);
        ctx.fillStyle = '#15171b'; ctx.font = 'bold 19px monospace'; ctx.textAlign = 'center'; ctx.fillText('286-753-3', 128, 33);
        ctx.fillStyle = '#d9a116'; ctx.beginPath(); ctx.moveTo(32, 12); ctx.lineTo(50, 44); ctx.lineTo(14, 44); ctx.closePath(); ctx.fill();
        for (let i = 0; i < 5; i++) { ctx.fillStyle = i % 2 === 0 ? '#c92a2a' : '#f1f5f9'; ctx.fillRect(202 + i * 9, 14, 9, 26); }
        return new THREE.MeshStandardMaterial({ color: 0xffffff, map: new THREE.CanvasTexture(c), roughness: 0.60, metalness: 0.12, transparent: true, opacity: 1 });
      };

      const makeCabinetMat = () => {
        const c = document.createElement('canvas'); c.width = 256; c.height = 128;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#d1bc93'; ctx.fillRect(0, 0, 256, 128);
        for (const dx of [9, 132]) {
          ctx.strokeStyle = 'rgba(38,30,20,0.72)'; ctx.lineWidth = 2; ctx.strokeRect(dx, 9, 115, 110);
          ctx.fillStyle = '#1b1f25'; ctx.fillRect(dx + 97, 54, 11, 20);
          for (let ly = 21; ly < 105; ly += 8) { ctx.fillStyle = '#1f2329'; ctx.fillRect(dx + 13, ly, 76, 3); }
        }
        ctx.fillStyle = '#d9a116'; ctx.fillRect(219, 15, 19, 14);
        return new THREE.MeshStandardMaterial({ color: 0xffffff, map: new THREE.CanvasTexture(c), roughness: 0.66, metalness: 0.18, transparent: true, opacity: 1 });
      };

      const sandLightPBR = makeWeatheredSandPBR(0xd8c39b, 1.0);
      const sandDarkPBR = makeWeatheredSandPBR(0xb29c73, 1.25);
      const assets = {
        // bumpScale задаётся в единицах сцены, а установка уменьшена в 0,0012 раза: без множителя рельеф превращается в чёрно-белую рябь
        sandLightM: new THREE.MeshStandardMaterial({ color: 0xffffff, map: sandLightPBR.map, bumpMap: sandLightPBR.bumpMap, bumpScale: 0.018 * ARROW_UNIT_SCALE, roughness: 0.72, metalness: 0.16, transparent: true, opacity: 1 }),
        sandDarkM: new THREE.MeshStandardMaterial({ color: 0xffffff, map: sandDarkPBR.map, bumpMap: sandDarkPBR.bumpMap, bumpScale: 0.022 * ARROW_UNIT_SCALE, roughness: 0.78, metalness: 0.22, transparent: true, opacity: 1 }),
        darkSteelM: new THREE.MeshStandardMaterial({ color: 0x1b1f25, roughness: 0.58, metalness: 0.54, transparent: true, opacity: 1 }),
        gunmetalM: new THREE.MeshStandardMaterial({ color: 0x333840, roughness: 0.52, metalness: 0.62, transparent: true, opacity: 1 }),
        tireM: new THREE.MeshStandardMaterial({ color: 0xffffff, map: makeTireTex(), roughness: 0.90, metalness: 0.04, transparent: true, opacity: 1 }),
        chromeM: new THREE.MeshStandardMaterial({ color: 0xe6ecf2, roughness: 0.16, metalness: 0.92, transparent: true, opacity: 1 }),
        oliveTarpM: new THREE.MeshStandardMaterial({ color: 0x4c4932, roughness: 0.94, metalness: 0.02, transparent: true, opacity: 1 }),
        redLightM: new THREE.MeshStandardMaterial({ color: 0xdc2626, emissive: 0x450a0a, roughness: 0.25, metalness: 0.2, transparent: true, opacity: 1 }),
        amberLightM: new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0x451a03, roughness: 0.25, metalness: 0.2, transparent: true, opacity: 1 }),
        cabinetM: makeCabinetMat(),
        unitNumM: makeUnitMat(),
        serialPlateM: makeSerialMat(),
        numMats: { '1': makeNumMat('1'), '2': makeNumMat('2'), '5': makeNumMat('5'), '6': makeNumMat('6') },
        canMats: ['34121', '30215', '32814', '31904', '33508', '34012'].map(
          (s) => new THREE.MeshStandardMaterial({ color: 0xffffff, map: makeCanTex(s), bumpMap: sandLightPBR.bumpMap, bumpScale: 0.014 * ARROW_UNIT_SCALE, roughness: 0.66, metalness: 0.16, transparent: true, opacity: 1 })
        )
      };
      this._arrowLauncherAssets = assets;
      return assets;
    }

    // Облака — пушистые 3D-облачка (16 рисунков в атласе), сотни тысяч по всей карте. Одни и те же облачка видны
    // и вблизи, и из космоса: сверху они складываются в сеть. Где их много, а где ясно, решает карта погоды,
    // новая при каждом входе (_makeWeatherMap).
    _buildClouds3D() {
      this.cloudsGroup = new THREE.Group();
      this.cloudsGroup.visible = this.showClouds;
      this.cloudWindTime = 0;

      const nw = window.latLonToXZ(60, -14);
      const se = window.latLonToXZ(2, 90);
      const rect = new THREE.Vector4(nw.x, nw.z, se.x - nw.x, se.z - nw.z);
      if (this.cloudAmount === undefined) this.cloudAmount = 0.8;
      this.cloudBias = { value: this.cloudAmount <= 0 ? -9 : (this.cloudAmount - 0.8) * 0.85 }; // общий для слоёв и облачков
      this._buildCloudShadows(rect);

      const map = new THREE.CanvasTexture(this._makeCloudAtlas());
      map.anisotropy = 4;
      map.premultiplyAlpha = true; // без этого уменьшенные облачка сереют по краям

      this.cloudMat = new THREE.ShaderMaterial({
        uniforms: { uMap: { value: map }, uInCloud: HAZE_UNIFORMS.uHazeInCloud, uHazeOn: HAZE_UNIFORMS.uHazeOn, uHazeSunDir: HAZE_UNIFORMS.uHazeSunDir, uPxPerUnit: { value: 800 }, uNearFade: { value: 1 }, uClear: { value: 0 }, uClearR: { value: new THREE.Vector2(3, 4.5) } },
        vertexShader: `
          uniform float uPxPerUnit;
          uniform float uClear;
          uniform vec2 uClearR;
          varying float vSoft;
          varying float vDith;
          varying vec4 vGraze;
          varying vec2 vGrazeLim;
          attribute vec4 aA; // центр, ширина
          attribute vec4 aB; // высота, плотность, номер рисунка + случайная дробь, яркость (у перистых — направление ветра)
          uniform float uInCloud;
          uniform float uNearFade;
          uniform float uHazeOn;
          ${HAZE_COLOR_GLSL}
          varying vec2 vUv;
          varying float vAlpha;
          varying float vTint;
          varying float vHaze;
          varying float vAbove;
          varying vec3 vRay;
          #include <common>
          #include <logdepthbuf_pars_vertex>
          void main() {
            vec3 center = (modelMatrix * vec4(aA.xyz, 1.0)).xyz;
            vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
            vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
            vec3 toCam = cameraPosition - center;
            vRay = -toCam;
            float dist = length(toCam);
            float idx = floor(aB.z);
            float rnd = fract(aB.z);
            vDith = floor(rnd * 997.0) * 0.618;
            float cirrus = step(11.5, idx);
            float above = smoothstep(0.35, 0.95, toCam.y / dist) * (1.0 - cirrus);
            if (cirrus > 0.5) {
              // Перистые лежат тонким слоем вдоль ветра, а не поворачиваются за камерой
              right = vec3(cos(aB.w), 0.0, sin(aB.w));
              up = vec3(-sin(aB.w), 0.0, cos(aB.w));
            }
            // Сбоку у облака ровное основание, сверху оно округлее
            center += toCam / dist * aB.x * 0.6 * above; // нижний край не врезается в землю
            vec2 q = vec2(position.x, position.y + 0.30 * (1.0 - above) * (1.0 - cirrus)) * vec2(aA.w, aB.x * (1.0 + 0.35 * above));
            // Издалека соседние облачка чуть шире и сливаются в сплошную пелену, а не в россыпь точек
            q *= 1.0 + 0.45 * smoothstep(110.0, 420.0, dist) * (1.0 - cirrus);
            // Издалека облачко занимает пару пикселей, и его край мерцал при любом движении камеры: не даём ему стать
            // тоньше трёх пикселей, а плотность снижаем во столько же раз — облачность в целом та же
            vec2 px = vec2(aA.w, aB.x) * uPxPerUnit / dist;
            vec2 grow = max(vec2(1.0), 3.5 / max(px, vec2(0.05)));
            q *= grow;
            float thin = 1.0 / (grow.x * grow.y);
            vSoft = 1.0 - smoothstep(4.0, 14.0, min(px.x, px.y));
            vec2 uv0 = clamp(position.xy + 0.5, 0.01, 0.99);
            if (rnd > 0.5) uv0.x = 1.0 - uv0.x;
            vUv = vec2((mod(idx, 4.0) + uv0.x) * 0.25, 1.0 - (floor(idx * 0.25) + 1.0 - uv0.y) * 0.25);
            // Сверху видны освещённые вершины: облака белые, без серых теней (как на снимках с орбиты)
            vTint = mix(mix(aB.w, 1.0, above * 0.7), 1.0, cirrus);
            // Вблизи у облачного слоя виден рельеф, издалека он ровный белый
            vAbove = above * mix(0.25, 1.0, smoothstep(15.0, 90.0, dist));
            // Дымка — тот же воздух, что и над землёй: толщина по лучу от камеры до облака с учётом высот,
            // у горизонта облака растворяются в белёсой пелене. От поворота камеры и зума не скачет
            float dKm = dist * 4.0;
            float h0 = max(center.y, 0.0) * 4.0, h1 = max(cameraPosition.y, 0.0) * 4.0;
            float dh = h1 - h0;
            float mie = abs(dh) < 0.05 ? exp(-h0 / 2.5) : 2.5 * (exp(-h0 / 2.5) - exp(-h1 / 2.5)) / dh;
            float ray = abs(dh) < 0.05 ? exp(-h0 / 8.0) : 8.0 * (exp(-h0 / 8.0) - exp(-h1 / 8.0)) / dh;
            // Облака за ~75 км у земли тонут в той же дымке, что и рельеф
            vHaze = (1.0 - exp(-dKm * (mie * 0.0147 + ray * 0.0041) * (1.0 - 0.65 * hazeOrbit(h1))) * (1.0 - hazeLimit(dKm * 0.7, h1, max(toCam.y, 0.0) / dist))) * hazeNear(dKm) * uHazeOn;
            // С высоты облака не пропадают даже у самого горизонта, только светлеют и голубеют в воздухе;
            // у земли полностью тонут в дымке
            float low = 1.0 - smoothstep(5.0, 20.0, h1);
            float cEl = max(toCam.y, 0.0) / dist;
            vHaze *= mix(0.72, 1.0, max(low, 1.0 - smoothstep(0.0, 0.03, cEl - hazeHorizon(h1))));
            // Внутри облака дальние облака тонут в его тумане и не просвечивают сквозь ближние клубы
            float fog = uInCloud * (1.0 - exp(-dKm / 2.5));
            vHaze = max(vHaze, fog);
            vAlpha = thin * aB.y * smoothstep(0.65, 2.0, dist) * (1.0 - smoothstep(0.80, 1.0, vHaze) * low) * (1.0 - smoothstep(0.45, 0.85, fog)) * hazeEdge(h1, cEl);
            vec3 wp = center + right * q.x + up * q.y;
            // Широкое облачко сбоку от камеры пропадало за один кадр, когда его плоскость проходила мимо глаза: внутри облаков
            // весь экран мигал. Гасим его плавно по глубине перед камерой (в роликах — как снималось)
            float ahead = -(viewMatrix * vec4(center, 1.0)).z;
            vAlpha *= mix(1.0, smoothstep(0.0, 0.9, ahead), uNearFade * (1.0 - cirrus));
            vAlpha *= 1.0 - uClear * (1.0 - smoothstep(uClearR.x, uClearR.y, dist)); // «Power»: камера пролетает слой без белого экрана
            // Перистый слой (12–16 км) с близкой высоты виден почти с ребра: волокна сжимались в прямую светлую черту
            // во весь экран. Гасим по углу луча в каждой точке; далеко над слоем такой черты нет, там он виден до горизонта
            vGraze = vec4(wp - cameraPosition, cirrus);
            float flat1 = 1.0 - smoothstep(2.5, 9.0, abs(cameraPosition.y - 3.5));
            vGrazeLim = mix(vec2(0.012, 0.06), vec2(0.10, 0.32), flat1);
            gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
            #include <logdepthbuf_vertex>
          }`,
        fragmentShader: `
          uniform sampler2D uMap;
          varying float vSoft;
          varying float vDith;
          varying vec4 vGraze;
          varying vec2 vGrazeLim;
          varying vec2 vUv;
          varying float vAlpha;
          varying float vTint;
          varying float vHaze;
          varying float vAbove;
          varying vec3 vRay;
          uniform vec3 uHazeSunDir;
          ${HAZE_COLOR_GLSL}
          #include <common>
          #include <logdepthbuf_pars_fragment>
          void main() {
            vec4 tex = texture2D(uMap, vUv, vSoft); // мелкие рисунки берём на ступень мягче
            // Плотнее в теле облака, мягкий край остаётся: полупрозрачная белизна над тёмным морем выглядела серой
            float alpha = min(1.0, tex.a * vAlpha * 1.3);
            if (vGraze.w > 0.5) alpha *= smoothstep(vGrazeLim.x, vGrazeLim.y, abs(vGraze.y) / length(vGraze.xyz));
            // Даль, растворённая в дымке: десятки слоёв с плотностью 1–3% складывались с ошибкой округления цвета, и над
            // горизонтом проступала мятная полоса. Рисуем реже, но плотнее: в среднем то же, а ошибка не копится
            float lim = 0.10 * smoothstep(0.6, 0.8, vHaze);
            if (alpha < lim) {
              if (alpha < lim * fract(52.9829189 * fract(dot(gl_FragCoord.xy + floor(vDith + 0.5), vec2(0.06711056, 0.00583715))))) discard;
              alpha = lim;
            }
            if (alpha < 0.012) discard;
            float L = tex.a > 0.004 ? tex.r / tex.a : 1.0;
            // Облака белые: тень в основании только лёгкая, для объёма, без серых масс
            L = 0.45 + 0.55 * mix(L, 1.0, vAbove * 0.6) * mix(0.9, 1.0, vTint);
            vec3 col = mix(vec3(0.76, 0.80, 0.88), vec3(1.0, 0.99, 0.96), smoothstep(0.45, 0.98, L));
            col = mix(col, hazeAirColor(vRay, uHazeSunDir), vHaze);
            gl_FragColor = vec4(col * alpha, alpha);
            #include <logdepthbuf_fragment>
          }`,
        transparent: true,
        blending: THREE.CustomBlending,
        blendEquation: THREE.AddEquation,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        depthWrite: false,
        side: THREE.DoubleSide
      });

      this.cloudChunks = [];
      this._cloudRect = rect;
      this._cloudJob = this._spawnClouds(rect);
      this.scene.add(this.cloudsGroup);
    }

    // Генератор: расставляет облачка участками, начиная от Израиля. Работа разбита по кадрам, загрузка не подвисает.
    *_spawnClouds(rect) {
      const step = (this.touchUi ? 3.2 : 2.0) * (1 + Math.max(0, this.cloudAmount - 0.8) * 2);
      const SIZE = 96;
      const list = [];
      for (let z = rect.y + 40; z < rect.y + rect.w - 40; z += SIZE) {
        for (let x = rect.x + 40; x < rect.x + rect.z - 40; x += SIZE) list.push([x, z]);
      }
      const d = (c) => Math.hypot(c[0] + SIZE / 2, c[1] + SIZE / 2);
      list.sort((a, b) => d(a) - d(b));
      const quad = new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3);
      const n = Math.ceil(SIZE / step);
      const st = SIZE / n;
      for (const [x0, z0] of list) {
        const a = [];
        const b = [];
        const add = (x, y, z, w, h, al, tint, kind) => {
          a.push(x - x0 - SIZE / 2, y, z - z0 - SIZE / 2, w);
          b.push(h, al, kind + Math.random() * 0.998, tint);
        };
        for (let j = 0; j < n; j++) {
          yield;
          for (let i = 0; i < n; i++) {
            const x = x0 + (i + Math.random()) * st;
            const z = z0 + (j + Math.random()) * st;
            const body = this._cloudField(x, z);
            if (body < 0.004) continue;
            const k = Math.min(1, body / 0.26);
            const type = this._cfType; // 0 — слоистая облачность, 1 — кучевая
            const high = this._cfHigh; // высота яруса в этом районе, 0..1
            const ground = this.getTerrainY(x, z);
            // Светотень: если в сторону солнца облачность плотнее, это место в тени, если реже — освещённый склон
            const relief = (body - this._cloudField(x - 1.8, z + 1.6)) * 4.2;
            const tint = Math.max(0.5, Math.min(1, 0.72 + relief + 0.12 * k + 0.08 * Math.random()));
            if (Math.random() > (type - 0.12) * 3.2) {
              if (k < 0.18 && Math.random() < 0.6) continue; // без тонкой полупрозрачной (серой над морем) пелены
              // Слоистые: низкая сплошная пелена из широких плоских облаков
              const w = st * (2.1 + 1.9 * k) * (0.8 + 0.5 * Math.random());
              const y = Math.max(ground + 0.16, 0.63 + 0.45 * high + 0.12 * Math.random());
              add(x, y, z, w, w * (0.40 + 0.14 * Math.random()), Math.min(0.9, 0.48 + k * 0.55), Math.min(1, tint + 0.06), 8 + ((Math.random() * 4) | 0));
              // Из пелены местами выступают пухлые вершины
              if (k > 0.3 && Math.random() < 0.45) {
                const r = st * (0.9 + 1.1 * Math.random());
                add(x + (Math.random() - 0.5) * st, y + 0.15, z + (Math.random() - 0.5) * st, r, r * 0.55, 0.45 + 0.4 * k, Math.min(1, tint + 0.12), (Math.random() * 8) | 0);
              }
              continue;
            }
            // Кучевые: основание на высоте яруса (2,4–7,5 км), размер и пропорции у каждого свои
            const small = 1 - 0.38 * high; // чем выше ярус, тем мельче облачка
            const w = st * (1.15 + 1.75 * k) * (0.6 + 0.95 * Math.random() * Math.random() + 0.25 * Math.random()) * small;
            const h = w * (0.42 + 0.26 * Math.random());
            const y = Math.max(ground + 0.14, 0.60 + 1.28 * high + 0.09 * Math.random());
            const al = Math.min(0.92, 0.6 + k * 0.42 + Math.random() * 0.12);
            const pick = () => (Math.random() * 8) | 0;
            add(x, y, z, w, h, al, tint, pick());
            // Облако — группа из нескольких слитых клубов разного размера, а не одиночный значок
            const mates = this.touchUi ? 1 : 1 + ((Math.random() * 2) | 0);
            for (let t = 0; t < mates; t++) {
              const r = 0.55 + 0.4 * Math.random();
              const turn = Math.random() * 6.283;
              add(x + Math.cos(turn) * w * 0.5, y - h * 0.08, z + Math.sin(turn) * w * 0.45, w * r, h * r * 0.85, al * (0.8 + 0.15 * Math.random()), tint, pick());
            }
            // Мягкая пелена под группой связывает облачка в одну массу
            if (k > 0.3) {
              const wb = w * (1.6 + 0.6 * Math.random());
              add(x, y - h * 0.12, z, wb, wb * 0.32, al * 0.85, Math.min(1, tint + 0.04), 8 + ((Math.random() * 4) | 0));
            }
            // Плотные очаги растут вверх; самые сильные — грозовые башни до 10–11 км
            const tower = k > 0.92 && type > 0.6 && w > st * 2.2 && Math.random() < 0.6;
            const tiers = tower ? 3 : k > 0.7 ? 1 : 0;
            for (let t = 1; t <= tiers; t++) {
              const r = tower ? 1.0 - 0.08 * t : 0.85;
              const off = tower ? w * 0.3 : w * 0.6;
              add(x + (Math.random() - 0.5) * off, y + h * (tower ? 0.22 : 0.14) * t, z + (Math.random() - 0.5) * off, w * r, h * r, al * 0.9, Math.min(1, tint + 0.08 * t), pick());
            }
          }
        }
        // Перистые: отдельный ярус 12–16 км, длинные тонкие волокна вдоль ветра, часто и там, где внизу ясно
        const CI = 8;
        for (let cz = 0; cz < SIZE; cz += CI) {
          for (let cx = 0; cx < SIZE; cx += CI) {
            const x = x0 + cx + Math.random() * CI;
            const z = z0 + cz + Math.random() * CI;
            const m = this._cirrusField(x, z);
            if (m <= 0 || Math.random() > 0.35 + m) continue;
            const w = 11 + Math.random() * 15;
            add(x, 3.0 + Math.random() * 1.0, z, w, w * (0.34 + 0.26 * Math.random()), 0.14 + 0.30 * Math.min(1, m), this._cfWind + (Math.random() - 0.5) * 0.22, 12 + ((Math.random() * 4) | 0));
          }
        }
        const count = a.length / 4;
        if (!count) continue;
        const geo = new THREE.InstancedBufferGeometry();
        geo.setAttribute('position', quad);
        geo.setIndex([0, 1, 2, 0, 2, 3]);
        const srcA = new Float32Array(a);
        const srcB = new Float32Array(b);
        geo.setAttribute('aA', new THREE.InstancedBufferAttribute(srcA.slice(), 4));
        geo.setAttribute('aB', new THREE.InstancedBufferAttribute(srcB.slice(), 4));
        geo.instanceCount = count;
        geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), SIZE * 0.76);
        const mesh = new THREE.Mesh(geo, this.cloudMat);
        mesh.position.set(x0 + SIZE / 2, 0, z0 + SIZE / 2);
        mesh.renderOrder = 15; // точный порядок (от дальних к ближним) — в _updateClouds3D
        this.cloudsGroup.add(mesh);
        this.cloudChunks.push({ mesh, srcA, srcB, count, order: null, dx: 9, dy: 9, dz: 9, nx: NaN });
      }
    }

    // Внутри участка облачка рисуются от дальних к ближним. Сортировка точная (поразрядная по 32-битному ключу):
    // при грубых корзинах близкие облачка менялись местами туда-обратно, и на стыках «прыгала» текстура.
    // fx/fy/fz заданы — ключ это глубина вдоль взгляда (облачка повёрнуты к экрану, поэтому так порядок верен
    // при любом движении камеры); иначе — расстояние до камеры (для дальних участков).
    _sortCloudChunk(c, lx, ly, lz, fx, fy, fz) {
      const { srcA, srcB, count } = c;
      let S = this._cloudSort;
      if (!S || S.n < count) {
        const n = Math.max(count, 4096);
        const f = new Float32Array(n);
        S = this._cloudSort = { n, f, u: new Uint32Array(f.buffer), i0: new Uint32Array(n), i1: new Uint32Array(n), k1: new Uint32Array(n), cnt: new Uint32Array(2048) };
      }
      const { f, u, cnt } = S;
      let max = -Infinity;
      const view = fx !== undefined;
      for (let i = 0; i < count; i++) {
        const o = i * 4;
        const dx = srcA[o] - lx, dy = srcA[o + 1] - ly, dz = srcA[o + 2] - lz;
        const dist = Math.hypot(dx, dy, dz) || 1e-6;
        let d;
        if (view) {
          // Как в шейдере: при взгляде сверху облачко сдвинуто к камере
          let a = 0;
          if (srcB[o + 2] < 12) {
            const t = Math.max(0, Math.min(1, (-dy / dist - 0.35) / 0.6));
            a = t * t * (3 - 2 * t) * srcB[o] * 0.6;
          }
          d = (dx * fx + dy * fy + dz * fz) * (1 - a / dist);
        } else d = dist;
        f[i] = d;
        if (d > max) max = d;
      }
      // Ключ ≥ 0, у неотрицательных float порядок битов совпадает с порядком чисел; по возрастанию — от дальних
      for (let i = 0; i < count; i++) f[i] = max - f[i];
      let src = S.i0, dst = S.i1, key = u, tmp = S.k1;
      for (let i = 0; i < count; i++) src[i] = i;
      for (let shift = 0; shift < 32; shift += 11) {
        cnt.fill(0);
        for (let i = 0; i < count; i++) cnt[(key[src[i]] >>> shift) & 2047]++;
        let sum = 0;
        for (let k = 0; k < 2048; k++) {
          const v = cnt[k];
          cnt[k] = sum;
          sum += v;
        }
        for (let i = 0; i < count; i++) {
          const id = src[i];
          dst[cnt[(key[id] >>> shift) & 2047]++] = id;
        }
        const t = src;
        src = dst;
        dst = t;
      }
      // Порядок не изменился — буферы видеокарте не пересылаем
      if (!c.order) c.order = new Uint32Array(count).fill(0xffffffff);
      const order = c.order;
      let same = true;
      for (let i = 0; i < count; i++) {
        if (order[i] !== src[i]) {
          same = false;
          break;
        }
      }
      if (same) return;
      order.set(src.subarray(0, count));
      const A = c.mesh.geometry.attributes.aA;
      const Bt = c.mesh.geometry.attributes.aB;
      for (let i = 0; i < count; i++) {
        const t = i * 4;
        const o = src[i] * 4;
        for (let m = 0; m < 4; m++) {
          A.array[t + m] = srcA[o + m];
          Bt.array[t + m] = srcB[o + m];
        }
      }
      A.needsUpdate = Bt.needsUpdate = true;
    }

    _updateClouds3D(dt, simDt) {
      if (!this.cloudsGroup) return;
      // «Облака 2» и прежние облака переключаются отдельно. Ролики Power идут с прежними, как снимались
      const film = !!this.powerRunning || !!this.trailerRunning;
      const oldOn = film ? this.showClouds || this.showClouds2 : this.showClouds;
      this.cloudsGroup.visible = oldOn;
      this.clouds2.update(simDt, dt, this.cloudAmount, this.showClouds2 && !film);
      if (!oldOn) {
        HAZE_UNIFORMS.uHazeInCloud.value = 0;
        return; // выключенные прежние облака не строятся и не обновляются
      }
      if (this._cloudJob && !this._cloudMapsLeft) {
        const t0 = performance.now();
        let done = false;
        while (!done && performance.now() - t0 < 7) done = this._cloudJob.next().done;
        if (done) this._cloudJob = null;
      }
      this.cloudWindTime += Math.min(simDt, dt * 4); // на паузе облака стоят
      const wind = this.cloudWindTime * 0.02;
      this.cloudsGroup.position.x = wind;
      this.cloudMat.uniforms.uNearFade.value = film ? 0 : 1;
      this.cloudShadow.material.uniforms.uWind.value = wind;
      this.cloudMat.uniforms.uPxPerUnit.value = this._viewH / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
      const cam = this.camera.position;
      // Камера в облаке: поле облачности под ней и высота в пределах яруса; плавно, без скачков
      let inside = 0;
      if (this.cloudAmount > 0 && cam.y > 0.5 && cam.y < 2.4) {
        const f = this._cloudField(cam.x - wind, cam.z);
        inside = Math.max(0, Math.min(1, (f - 0.08) / 0.15)) * Math.min(1, (cam.y - 0.5) / 0.15, (2.4 - cam.y) / 0.4);
      }
      const ic = HAZE_UNIFORMS.uHazeInCloud;
      HAZE_UNIFORMS.uDetail.value = this.powerRunning && this._power && this._power.cfg.groundDetail ? 1 : 0;
      // «Power»: ближние облака растворяются, чтобы не заливать кадр белым (у РСЗО — весь ролик, дальние остаются)
      const PW = this.powerRunning ? this._power : null;
      const flying = PW && (PW.cfg.cloudClearAll || PW.phase === 'LAUNCH_CLOSEUP' || PW.phase === 'ASCENT_TRACK_WARP' || PW.phase === 'INTERCEPT_CRUISE_WARP');
      const wantClear = flying && PW.cfg.cloudClear ? PW.cfg.cloudClear : 0;
      const uc = this.cloudMat.uniforms.uClear;
      const uR = this.cloudMat.uniforms.uClearR.value;
      if (wantClear && PW.cfg.cloudClearR) uR.set(PW.cfg.cloudClearR[0], PW.cfg.cloudClearR[1]);
      else if (wantClear) uR.set(3, 4.5);
      // на первом кадре пуска и на склейке — сразу, в полёте плавно
      uc.value = PW && (PW.phaseReal < 0.1 && PW.phase === 'LAUNCH_CLOSEUP') ? wantClear : PW && !PW.cfg.cloudClearAll && (PW.phase === 'INTERCEPT_SLOWMO_FINALE' || PW.phase === 'COMPLETE_HOLD') ? 0 : uc.value + (wantClear - uc.value) * Math.min(1, dt * 8);
      inside *= 1 - uc.value;
      ic.value += (inside * 0.85 - ic.value) * Math.min(1, dt * 3);
      const fwd = this._cloudFwd || (this._cloudFwd = new THREE.Vector3());
      this.camera.getWorldDirection(fwd);
      let budget = 3; // дальних участков — не больше трёх пересортировок за кадр
      for (const c of this.cloudChunks) {
        const lx = cam.x - wind - c.mesh.position.x;
        const lz = cam.z - c.mesh.position.z;
        // Порядок участков задаём сами: дальние раньше ближних. Встроенная сортировка three.js считала участок,
        // чей центр позади камеры, самым дальним, и далёкие облака рисовались поверх ближних
        c.mesh.renderOrder = 15 - Math.min(0.9, Math.hypot(lx, lz) * 1e-4);
        // Участок, в котором или рядом с которым камера среди облаков: порядок точный каждый кадр, без запаздывания
        const nearGap = Math.hypot(Math.max(0, Math.abs(lx) - 48), Math.max(0, Math.abs(lz) - 48), Math.max(0, cam.y - 4));
        if (nearGap < 30) {
          if (c.nx === lx && c.ny === cam.y && c.nz === lz && c.fx === fwd.x && c.fy === fwd.y && c.fz === fwd.z) continue;
          c.nx = lx;
          c.ny = cam.y;
          c.nz = lz;
          c.fx = fwd.x;
          c.fy = fwd.y;
          c.fz = fwd.z;
          c.dx = 9; // при удалении сразу пересортировать по-дальнему
          this._sortCloudChunk(c, lx, cam.y, lz, fwd.x, fwd.y, fwd.z);
          continue;
        }
        c.nx = NaN;
        if (budget <= 0) continue;
        const len = Math.hypot(lx, cam.y, lz);
        if (len > 420) continue; // дальше порядок неразличим
        const ux = lx / len, uy = cam.y / len, uz = lz / len;
        if (Math.hypot(ux - c.dx, uy - c.dy, uz - c.dz) < 0.06) continue;
        c.dx = ux;
        c.dy = uy;
        c.dz = uz;
        this._sortCloudChunk(c, lx, cam.y, lz);
        budget--;
      }
    }

    // Мягкая тень облаков на земле: то же поле облачности, что и у облачков, сдвинутое от солнца
    _buildCloudShadows(rect) {
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uWeather: { value: this._makeWeatherMap(rect) },
          uNoise: { value: this._makeCloudNoise() },
          uRect: { value: rect },
          uWind: { value: 0 },
          uBias: this.cloudBias
        },
        vertexShader: `
          varying vec3 vPos;
          #include <common>
          #include <logdepthbuf_pars_vertex>
          void main() {
            vPos = (modelMatrix * vec4(position, 1.0)).xyz;
            gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
            #include <logdepthbuf_vertex>
          }`,
        fragmentShader: `
          uniform sampler2D uWeather;
          uniform sampler2D uNoise;
          uniform vec4 uRect;
          uniform float uWind;
          uniform float uBias;
          varying vec3 vPos;
          ${HAZE_COLOR_GLSL}
          #include <common>
          #include <logdepthbuf_pars_fragment>
          void main() {
            #include <logdepthbuf_fragment>
            vec3 rd = normalize(vPos - cameraPosition);
            if (cameraPosition.y < 0.6 || rd.y > -0.02) discard;
            vec2 g = cameraPosition.xz - rd.xz * cameraPosition.y / rd.y + vec2(-1.12, 1.0) - vec2(uWind, 0.0);
            vec4 w = texture2D(uWeather, (g - uRect.xy) / uRect.zw);
            if (1.02 - w.x * 0.86 - uBias > 0.93) discard;
            vec2 q = g + (w.zw - 0.5) * 46.0;
            vec4 a = texture2D(uNoise, q / 71.0);
            vec4 b = texture2D(uNoise, (mat2(0.788, 0.616, -0.616, 0.788) * q + 11.3) / 23.0);
            float c = texture2D(uNoise, (q + 4.7) / 5.3).r;
            float body = mix(a.r * 0.62 + b.r * 0.38, a.r * 0.42 + b.r * 0.20 + b.g * 0.38, w.y) + (c - 0.5) * 0.3 - (1.02 - w.x * 0.86) + uBias;
            float s = clamp(body * 4.0 + 0.1, 0.0, 1.0) * 0.24 * smoothstep(0.6, 4.0, cameraPosition.y) * smoothstep(-0.02, -0.12, rd.y + hazeHorizon(max(cameraPosition.y, 0.0) * 4.0));
            if (s < 0.01) discard;
            gl_FragColor = vec4(0.0, 0.0, 0.0, s);
          }`,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide
      });
      HAZE_UNIFORMS.uSeaNoise.value = mat.uniforms.uNoise.value; // тот же шум рябит море
      const geo = new THREE.PlaneGeometry(rect.z, rect.w);
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(rect.x + rect.z / 2, 0.55, rect.y + rect.w / 2);
      mesh.frustumCulled = false;
      mesh.renderOrder = 13;
      this.cloudShadow = mesh;
      this.cloudsGroup.add(mesh);
    }

    // Билинейная выборка канала текстуры на процессоре
    _sampleTex(tex, u, v, ch, wrap) {
      const { data, width: W, height: H } = tex.image;
      let x = u * W - 0.5;
      let y = v * H - 0.5;
      if (!wrap) {
        x = Math.max(0, Math.min(W - 1.001, x));
        y = Math.max(0, Math.min(H - 1.001, y));
      }
      const ix = Math.floor(x), iy = Math.floor(y);
      const fx = x - ix, fy = y - iy;
      const x0 = wrap ? ix & (W - 1) : ix, y0 = wrap ? iy & (H - 1) : iy;
      const x1 = wrap ? (ix + 1) & (W - 1) : ix + 1, y1 = wrap ? (iy + 1) & (H - 1) : iy + 1;
      const a = data[(y0 * W + x0) * 4 + ch], b = data[(y0 * W + x1) * 4 + ch];
      const c = data[(y1 * W + x0) * 4 + ch], d = data[(y1 * W + x1) * 4 + ch];
      return (a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy) / 255;
    }

    // Перистая облачность: свой рисунок, не связанный с нижними ярусами. Больше нуля — есть; _cfWind — направление волокон
    _cirrusField(x, z) {
      if (this.cloudAmount <= 0) return -1;
      const N = this.cloudShadow.material.uniforms.uNoise.value;
      const o = this._cirrusSeed || (this._cirrusSeed = [Math.random(), Math.random()]);
      const m = this._sampleTex(N, x / 520 + o[0], z / 360 + o[1], 0, true) * 0.75 + this._sampleTex(N, x / 150 + o[1], z / 110 + o[0], 0, true) * 0.25;
      this._cfWind = (this._sampleTex(N, x / 900 + o[1], z / 900 + o[0], 0, true) - 0.5) * 1.6;
      return (m - 0.56) * 4.5 + (this.cloudAmount - 0.8) * 2.5;
    }

    // Поле облачности в точке карты: больше нуля — облако. Та же формула в шейдере теней (_buildCloudShadows)
    _cloudField(qx, qz) {
      const samp = this._sampleTex;
      const u = this.cloudShadow.material.uniforms;
      const rect = u.uRect.value;
      const wu = (qx - rect.x) / rect.z;
      const wv = (qz - rect.y) / rect.w;
      const cover = samp(u.uWeather.value, wu, wv, 0, false);
      const need = 1.02 - cover * 0.86 - this.cloudBias.value;
      if (need > 0.93) return -1;
      const type = samp(u.uWeather.value, wu, wv, 1, false);
      const N = u.uNoise.value;
      this._cfType = type;
      this._cfHigh = Math.max(0, Math.min(1, (samp(N, qx / 260 + 0.37, qz / 260 + 0.11, 0, true) - 0.25) * 2));
      qx += (samp(u.uWeather.value, wu, wv, 2, false) - 0.5) * 46;
      qz += (samp(u.uWeather.value, wu, wv, 3, false) - 0.5) * 46;
      const bx = (0.788 * qx - 0.616 * qz + 11.3) / 23;
      const bz = (0.616 * qx + 0.788 * qz + 11.3) / 23;
      const aR = samp(N, qx / 71, qz / 71, 0, true);
      const bR = samp(N, bx, bz, 0, true);
      const bG = samp(N, bx, bz, 1, true);
      const flat = aR * 0.62 + bR * 0.38;
      const cum = aR * 0.42 + bR * 0.2 + bG * 0.38;
      const cR = samp(N, (qx + 4.7) / 5.3, (qz + 4.7) / 5.3, 0, true);
      return flat + (cum - flat) * type + (cR - 0.5) * 0.3 - need;
    }

    // Карта погоды на всю карту мира симулятора: R — покрытие, G — тип (слоистые/кучевые). Каждый вход — новая.
    _makeWeatherMap(rect) {
      const W = 768, H = Math.round((W * rect.w) / rect.z);
      const lons = Float64Array.from({ length: W }, (_, x) => window.xzToLatLon(rect.x + ((x + 0.5) / W) * rect.z, 0).lon);
      const lats = Float64Array.from({ length: H }, (_, y) => window.xzToLatLon(0, rect.y + ((y + 0.5) / H) * rect.w).lat);
      const tex = new THREE.DataTexture(new Uint8Array(W * H * 4), W, H, THREE.RGBAFormat);
      tex.minFilter = tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;
      tex.needsUpdate = true;
      this._cloudMap(tex, cloudWeatherData, [W, H, lons, lats, (Math.random() * 0x7fffffff) | 0]);
      return tex;
    }

    // Карты облаков считаются в отдельном потоке (offload.js); облачка расставляются, когда готовы обе
    _cloudMap(tex, fn, args) {
      this._cloudMapsLeft = (this._cloudMapsLeft || 0) + 1;
      window.offload(fn, args, (data) => { tex.image.data.set(data); tex.needsUpdate = true; this._cloudMapsLeft--; });
    }

    // Бесшовная текстура шума 512×512: R — мягкий фрактальный шум, G — «клубы» (обратный ячеистый шум) для кучевых облаков
    _makeCloudNoise() {
      const N = 512;
      const tex = new THREE.DataTexture(new Uint8Array(N * N * 4), N, N, THREE.RGBAFormat);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = true;
      tex.needsUpdate = true;
      this._cloudMap(tex, cloudNoiseData, [N]);
      return tex;
    }

    setSystemPk(typeId, pct) {
      if (!typeId) return;
      const clamped = Math.max(0, Math.min(100, Number(pct)));
      if (!Number.isFinite(clamped)) return;
      if (!this.systemPk) this.systemPk = {};
      this.systemPk[typeId] = clamped;
    }

    setAllSystemsPk(pct) {
      const clamped = Math.max(0, Math.min(100, Number(pct)));
      if (!Number.isFinite(clamped)) return;
      ['iron-dome', 'davids-sling', 'arrow-2', 'arrow-3'].forEach((k) => {
        this.systemPk[k] = clamped;
      });
    }

    setMenuIdleOrbit(val) {
      this.menuIdleOrbit = !!val;
    }

    setMenuLocked(val) {
      this.menuLocked = !!val;
      if (this.menuLocked) {
        this.dragMode = null;
        this.keys.clear();
        if (this.activePointers) this.activePointers.clear();
      }
    }

    // Реалистичный горный ландшафт Израиля и Леванта (USGS/SRTM, км):
    // Прибрежная равнина (Тель-Авив, Нетания, Ашдод, Ашкелон, Крайот, Акко), Изреельская долина, долина Хулы и Беэр-Шева — ровные низменности!
    // Возвышаются ТОЛЬКО настоящие горные массивы: Хермон, Голаны, Галилея, Кармель, Самария, Иерусалим/Иудея, Негев, Ливан, Иордания, Синай!
    getTerrainHeightKm(lat, lon) {
      let coastLon = 34.76;
      if (lat >= 33.08) {
        coastLon = 35.10 + (lat - 33.08) * 0.45;
      } else if (lat >= 32.91) {
        coastLon = 35.075 + (lat - 32.91) * 0.15;
      } else if (lat >= 32.812) {
        const tb = (lat - 32.812) / 0.098;
        coastLon = 34.97 + 0.105 * Math.sin(tb * Math.PI * 0.5);
      } else if (lat >= 32.08) {
        coastLon = 34.76 + (lat - 32.08) * 0.285;
      } else if (lat >= 31.25) {
        coastLon = 34.22 + (lat - 31.25) * 0.65;
      } else {
        coastLon = 32.3 + (lat - 30.0) * 1.4;
      }
      if (lon < coastLon && lat > 31.05 && lat < 35.5) return 0;
      // Озеро Кинерет, Мёртвое море и Эйлатский залив — строго плоская вода (0.0)
      if (lat > 32.71 && lat < 32.89 && lon > 35.54 && lon < 35.64) return 0;
      if (lat > 31.02 && lat < 31.78 && lon > 35.36 && lon < 35.58) return 0;
      if (lat < 29.55 && lon > 34.91 && lon < 35.03) return 0;

      const g = (cLat, cLon, amp, rLat, rLon) => {
        const dLat = (lat - cLat) / rLat;
        const dLon = (lon - cLon) / rLon;
        const d2 = dLat * dLat + dLon * dLon;
        if (d2 > 9) return 0;
        return amp * Math.exp(-d2);
      };

      // 1. Гора Кармель (Хайфа, 546 м) — отдельный чёткий прибрежный хребет строго южнее порта Хайфы!
      const hCarmel =
        g(32.735, 35.042, 0.546, 0.068, 0.036) +
        g(32.778, 35.012, 0.31, 0.032, 0.022) +
        g(32.63, 35.01, 0.26, 0.055, 0.032);

      // 2. Все остальные горные массивы (не заходящие на плоскую прибрежную равнину Тель-Авива/Шарона/Шфелы!)
      let h = 0;
      // Гора Хермон (2.814 км) + Хар-Дов (1.529 км) + Антиливан
      h += g(33.416, 35.857, 2.814, 0.13, 0.13);
      h += g(33.30, 35.72, 1.42, 0.09, 0.09);
      h += g(33.76, 36.12, 2.30, 0.34, 0.19);
      // Хребет Ливан (Курнат-эс-Сауда 3.088 км, Саннин 2.628 км, Барук 1.943 км)
      h += g(34.30, 36.11, 3.088, 0.30, 0.18);
      h += g(33.94, 35.87, 2.628, 0.20, 0.14);
      h += g(33.68, 35.69, 1.943, 0.19, 0.12);
      // Голанские высоты (Одем 1.187 км, Бенталь/Авиталь 1.204 км, центральные/южные Голаны)
      h += g(33.15, 35.78, 1.204, 0.14, 0.10);
      h += g(32.92, 35.75, 0.62, 0.15, 0.10);
      // Галилейские горы: плавный естественный массив Верхней Галилеи (Мерон 1.208 км) с мягким переходом к Нижней Галилее
      h += g(33.00, 35.42, 1.18, 0.14, 0.14);
      h += g(32.97, 35.48, 0.35, 0.11, 0.10);
      h += g(33.17, 35.53, 0.68, 0.13, 0.065);
      // Нижняя Галилея (мягкие холмы Назарета, Тавор 588 м, Гильбоа 536 м)
      h += g(32.72, 35.33, 0.44, 0.10, 0.11);
      h += g(32.687, 35.390, 0.24, 0.045, 0.045);
      h += g(32.495, 35.415, 0.48, 0.075, 0.06);
      // Горы Самарии (Эваль 0.940 км, Гризим 0.881 км, Бааль-Хацор 1.016 км) — строго восточнее Шарона!
      h += g(32.22, 35.275, 0.940, 0.14, 0.085);
      h += g(31.98, 35.275, 1.016, 0.12, 0.08);
      // Иерусалимские и Иудейские горы (Иерусалим 0.830 км, Гуш-Эцион 0.960 км, Хеврон 1.026 км)
      h += g(31.78, 35.215, 0.830, 0.115, 0.08);
      h += g(31.65, 35.13, 0.950, 0.10, 0.075);
      h += g(31.53, 35.11, 1.026, 0.115, 0.085);
      // Пустынные горы Негева (Рамон 1.037 км, Мицпе-Рамон 0.89 км, Эйлатские горы 0.838 км)
      h += g(30.502, 34.639, 1.037, 0.22, 0.18);
      h += g(30.62, 34.84, 0.86, 0.16, 0.14);
      h += g(29.60, 34.88, 0.838, 0.20, 0.12);
      // Иорданское нагорье (Аджлун 1.247 км, Амман 1.05 км, Моав 1.25 км, Эдом 1.734 км)
      h += g(32.33, 35.78, 1.247, 0.28, 0.16);
      h += g(31.96, 35.92, 1.050, 0.26, 0.18);
      h += g(31.18, 35.72, 1.250, 0.32, 0.18);
      h += g(30.32, 35.56, 1.734, 0.38, 0.20);
      // Синайские горы (Джебель-Катрин 2.629 км)
      h += g(28.51, 33.96, 2.629, 0.44, 0.38);

      // Вырезаем реальные плоские долины Израиля:
      // 1) Прибрежная равнина (Гуш-Дан, Тель-Авив, Шарон, Ашдод, Ашкелон, Крайот/Акко) — ровная до предгорий!
      if (lat > 31.15 && lat < 33.08) {
        const plainWidth = lat > 32.82 ? 0.11 : 0.18;
        const distInland = lon - coastLon;
        if (distInland < plainWidth) {
          const t = Math.max(0, Math.min(1, (distInland - plainWidth * 0.42) / (plainWidth * 0.58)));
          h *= t * t * (3 - 2 * t);
        }
      }
      // 2) Изреельская долина (Афула — плоская долина между Кармелем, Галилеей и Самарией!)
      const dJezLat = (lat - 32.61) / 0.085;
      const dJezLon = (lon - 35.24) / 0.14;
      if (dJezLat * dJezLat + dJezLon * dJezLon < 4.5) {
        h *= 1.0 - 0.82 * Math.exp(-(dJezLat * dJezLat + dJezLon * dJezLon));
      }
      // 3) Долина Беэр-Шевы (плоская впадина между Хевронским нагорьем и горами Негева)
      const dBsLat = (lat - 31.23) / 0.14;
      const dBsLon = (lon - 34.78) / 0.20;
      if (dBsLat * dBsLat + dBsLon * dBsLon < 4.5) {
        h *= 1.0 - 0.78 * Math.exp(-(dBsLat * dBsLat + dBsLon * dBsLon));
      }
      // 4) Иорданская рифтовая долина, долина Хулы и Мёртвое море (плавный smoothstep по широте)
      const riftLon = 35.53 + (lat - 32.0) * 0.04;
      const dRift = (lon - riftLon) / 0.12;
      if (lat > 29.0 && lat < 33.55 && Math.abs(dRift) < 2.8) {
        const s0 = Math.max(0, Math.min(1, (lat - 29.1) / 0.55));
        const s1 = Math.max(0, Math.min(1, (33.42 - lat) / 0.55));
        const latFade = s0 * s0 * (3 - 2 * s0) * s1 * s1 * (3 - 2 * s1);
        h *= 1.0 - 0.88 * latFade * Math.exp(-dRift * dRift);
      }

      // Присоединяем прибрежную гору Кармель (не тронута обрезкой прибрежной равнины!)
      h = Math.max(h, hCarmel);

      // Естественный органический рельеф хребтов (без регулярной решётки, равнины идеально гладкие!)
      if (h > 0.08) {
        const ridge =
          0.05 * Math.sin(lat * 27 + lon * 19) * Math.cos(lat * 17 - lon * 31) +
          0.03 * Math.sin(lat * 43 - lon * 52 + 1.3);
        h = Math.max(0, h * (1 + ridge));
      }
      // Плавный спуск гор к воде у Кинерета, Мёртвого моря и Эйлатского залива: раньше высота обрывалась
      // до 0 ровно на краю прямоугольника воды, и получались вертикальные «стены» с растянутой текстурой
      const waterFade = (latMin, latMax, lonMin, lonMax, margin) => {
        const dLat = Math.max(latMin - lat, 0, lat - latMax);
        const dLon = Math.max(lonMin - lon, 0, lon - lonMax);
        const t = Math.min(1, Math.hypot(dLat, dLon) / margin);
        return t * t * (3 - 2 * t);
      };
      h *= waterFade(32.71, 32.89, 35.54, 35.64, 0.03);
      h *= waterFade(31.02, 31.78, 35.36, 35.58, 0.04);
      h *= waterFade(-90, 29.55, 34.91, 35.03, 0.06);
      return h;
    }

    getTerrainY(wx, wz) {
      if (!this.showTerrain3D) return 0;
      const ll = window.xzToLatLon(wx, wz);
      const hKm = this.getTerrainHeightKm(ll.lat, ll.lon);
      // Реалистичные относительные высоты USGS/SRTM с аккуратным коэффициентом рельефа 1.45× для чёткого 3D-объёма
      return hKm * window.KM_TO_UNITS * 1.45;
    }

    setShowBorders(val) {
      this.showBorders = !!val;
      if (this.borderGroup) {
        this.borderGroup.visible = this.showBorders;
      }
    }

    _drapeBordersToTerrain() {
      if (!this.borderLines || !this.borderLines.length) return;
      const yLift = 0.002; // 8 м: линия на земле, а не над ней
      let done = null;
      this.borderLines.forEach((lineObj) => {
        if (lineObj.material) {
          lineObj.material.depthTest = !!this.showTerrain3D;
          lineObj.material.needsUpdate = true;
        }
        const pos = lineObj.geometry && lineObj.geometry.attributes && lineObj.geometry.attributes.position;
        if (!pos || pos === done) return; // у обводки та же геометрия
        done = pos;
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i);
          const z = pos.getZ(i);
          pos.setY(i, this.getTerrainY(x, z) + yLift);
        }
        pos.needsUpdate = true;
      });
      // Геометрия собрана на высоте 0, а горы выше: сфера отсечения считается заново
      this.borderLines.forEach((l) => l.geometry.computeBoundingSphere());
    }

    _drapeDomesToTerrain() {
      if (!this.domeObjects) return;
      const yLift = this.showTerrain3D ? 0.018 : 0.004;
      Object.values(this.domeObjects).forEach(({ group, baseRing, sys }) => {
        if (!sys || !sys.centerXZ) return;
        const groundY = this.getTerrainY(sys.centerXZ.x, sys.centerXZ.z);
        group.position.set(sys.centerXZ.x, groundY, sys.centerXZ.z);
        const pos = baseRing && baseRing.geometry && baseRing.geometry.attributes && baseRing.geometry.attributes.position;
        if (pos) {
          for (let i = 0; i < pos.count; i++) {
            const rx = pos.getX(i);
            const rz = pos.getZ(i);
            const ty = this.getTerrainY(sys.centerXZ.x + rx, sys.centerXZ.z + rz);
            pos.setY(i, ty - groundY + yLift);
          }
          pos.needsUpdate = true;
        }
      });
    }

    setShowTerrain3D(val) {
      const next = !!val;
      if (this.showTerrain3D === next) return;
      this.showTerrain3D = next;
      if (this.terrainDepthMesh) this.terrainDepthMesh.visible = next;
      this._loadMapTiles();
      this._drapeBordersToTerrain();
      this._drapeDomesToTerrain();
      // Обновляем высоту всех батарей ПВО и ПУ угроз под рельеф
      this.systems.forEach((sys) => {
        const bat = this.batteryObjects && this.batteryObjects[sys.id];
        const y = sys.centerXZ ? this.getTerrainY(sys.centerXZ.x, sys.centerXZ.z) : 0;
        if (bat) bat.position.y = y;
        if (sys.launcherPos) sys.launcherPos.y = y + 0.002;
        const mk = this.batteryMarkers && this.batteryMarkers[sys.id];
        if (mk && mk.group) mk.group.position.y = y;
      });
      const updateLauncherList = (arr) => {
        (arr || []).forEach((l) => {
          if (!l || !l.basePos) return;
          const y = this.getTerrainY(l.basePos.x, l.basePos.z);
          l.basePos.y = y;
          if (l.root) l.root.position.y = y;
        });
      };
      updateLauncherList(this.mlrsLaunchers);
      if (this.shahabLaunchers) {
        updateLauncherList(this.shahabLaunchers.ballisticMid);
        updateLauncherList(this.shahabLaunchers.ballisticSpace);
      }
      if (this.padLaunchers) {
        updateLauncherList(this.padLaunchers.drone);
        updateLauncherList(this.padLaunchers.cruise);
      }
      if (this.threatLauncherMarkers) {
        this.threatLauncherMarkers.forEach((mk) => {
          if (mk && mk.launcher && mk.launcher.basePos && mk.group) {
            mk.group.position.y = mk.launcher.basePos.y + 0.006;
          }
        });
      }
    }

    toggleSystemDome(id) {
      if (!this.individualDomes) this.individualDomes = {};
      const next = !this.individualDomes[id];
      this.individualDomes[id] = next;
      this._updateDomeHighlight();
      return next;
    }

    isSystemDomeVisible(id) {
      return !!(this.showDomes || (this.individualDomes && this.individualDomes[id]));
    }

    // Мягкая радиальная текстура для реалистичных вспышек, огня и клубов дыма (без жёстких кругов!)
    _makeSoftGlowTexture() {
      const size = 128;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      g.addColorStop(0.0, 'rgba(255, 255, 255, 1)');
      g.addColorStop(0.22, 'rgba(255, 240, 200, 0.85)');
      g.addColorStop(0.5, 'rgba(255, 165, 60, 0.35)');
      g.addColorStop(0.8, 'rgba(255, 100, 20, 0.08)');
      g.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
      const tex = new THREE.CanvasTexture(canvas);
      tex.minFilter = THREE.LinearFilter;
      return tex;
    }

    // Точечная реалистичная текстура-искра двигателя «Тамир» (резкое крошечное горячее ядро без раздутого оранжевого шара)
    _makeTamirSparkTexture() {
      const size = 128;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      g.addColorStop(0.0, 'rgba(255, 252, 240, 1.0)');
      g.addColorStop(0.13, 'rgba(255, 242, 200, 0.92)');
      g.addColorStop(0.26, 'rgba(255, 198, 110, 0.36)');
      g.addColorStop(0.48, 'rgba(255, 145, 55, 0.08)');
      g.addColorStop(0.75, 'rgba(255, 100, 25, 0.015)');
      g.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
      const tex = new THREE.CanvasTexture(canvas);
      tex.minFilter = THREE.LinearFilter;
      return tex;
    }

    // Мягкая текстура ламинарного плазменного шлейфа (гауссовы края + тонкое горячее ядро + мягкий нос)
    _makeReentryRibbonTexture() {
      const w = 256;
      const h = 64;
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      const img = ctx.createImageData(w, h);
      const data = img.data;

      for (let y = 0; y < h; y++) {
        const v = (y + 0.5) / h;
        const dy = Math.abs(v - 0.5) * 2; // 0 в центре, 1 на краю
        const edgeZero = Math.max(0, 1 - dy * dy);
        const outer = Math.exp(-dy * dy * 5.6) * edgeZero;
        const core = Math.exp(-dy * dy * 30.0) * edgeZero;

        for (let x = 0; x < w; x++) {
          const u = x / (w - 1); // 0 = конец хвоста, 1 = нос БЧ
          // Плавное скругление переднего фронта у самого носа
          const headCap = u > 0.94 ? Math.sin(((1 - u) / 0.06) * Math.PI * 0.5) : 1.0;
          const tailFade = Math.pow(u, 2.15);
          const alpha = Math.min(1, (outer * 0.58 + core * 0.62 * Math.pow(u, 0.7)) * tailFade * headCap);

          const idx = (y * w + x) * 4;
          data[idx] = 255;
          data[idx + 1] = 255;
          data[idx + 2] = 255;
          data[idx + 3] = Math.round(alpha * 255);
        }
      }

      ctx.putImageData(img, 0, 0);
      const tex = new THREE.CanvasTexture(c);
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
      return tex;
    }

    // Мягкая текстура тонкого дымно-абляционного следа за остывающей плазмой
    _makeReentrySmokeTexture() {
      const w = 256;
      const h = 64;
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      const img = ctx.createImageData(w, h);
      const data = img.data;

      for (let y = 0; y < h; y++) {
        const v = (y + 0.5) / h;
        const dy = Math.abs(v - 0.5) * 2;
        const edgeZero = Math.max(0, 1 - dy * dy);
        const cross = Math.exp(-dy * dy * 4.8) * edgeZero;

        for (let x = 0; x < w; x++) {
          const u = x / (w - 1);
          const headFade = u > 0.78 ? Math.max(0, (1 - u) / 0.22) : 1.0;
          const tailFade = Math.pow(u, 1.4);
          const alpha = Math.min(1, cross * headFade * headFade * tailFade);

          const idx = (y * w + x) * 4;
          data[idx] = 220;
          data[idx + 1] = 212;
          data[idx + 2] = 205;
          data[idx + 3] = Math.round(alpha * 255);
        }
      }

      ctx.putImageData(img, 0, 0);
      const tex = new THREE.CanvasTexture(c);
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
      return tex;
    }

    // Плавный вертикальный градиент для обтекаемого свечения носа БЧ (без жёсткого обреза)
    _makeReentryBowTexture() {
      const c = document.createElement('canvas');
      c.width = 16;
      c.height = 128;
      const ctx = c.getContext('2d');
      const g = ctx.createLinearGradient(0, 0, 0, 128);
      g.addColorStop(0.0, 'rgba(255, 250, 232, 1.0)');
      g.addColorStop(0.18, 'rgba(255, 206, 128, 0.78)');
      g.addColorStop(0.52, 'rgba(255, 118, 38, 0.28)');
      g.addColorStop(0.85, 'rgba(220, 62, 16, 0.05)');
      g.addColorStop(1.0, 'rgba(200, 50, 10, 0.0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 16, 128);
      const tex = new THREE.CanvasTexture(c);
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
      return tex;
    }

    // ── VFX «космическая медуза» (VACUUM_HALO_VFX_CONFIG): собственный пул, без _spawnParticle ──
    // Все Group/геометрии/материалы создаются один раз здесь; во время симуляции только переиспользуются.
    _buildVacuumHaloPool() {
      const cfg = VACUUM_HALO_VFX_CONFIG;
      // Uniform Солнца — ТОТ ЖЕ uniform-объект, что и в шейдере атмосферы (не копия вектора):
      // любое изменение atmosphereUniforms.uSunDir.value автоматически видно и в гало.
      const sunDirUniform =
        this.atmosphereUniforms && this.atmosphereUniforms.uSunDir
          ? this.atmosphereUniforms.uSunDir
          : { value: this.sunLight.position.clone().normalize() };
      // Общие для всего пула uniform-объекты: яркость (cfg.brightness) и «ночной» фактор фона.
      // Ручной ночной режим в будущем: this.vacuumHaloNightOverride = 0..1 (null — авто по высоте камеры).
      this.haloSharedUniforms = {
        uBrightness: { value: cfg.brightness },
        uNight: { value: 1 }
      };
      this.haloSunDirUniform = sunDirUniform;
      if (this.vacuumHaloNightOverride === undefined) this.vacuumHaloNightOverride = null;

      // Объём газа: луч идёт сквозь мягкий сплюснутый диск поперёк оси и собирает плотность; жёстких границ и
      // «мыльного пузыря» нет. Местные координаты: диск до радиуса ~0.9, +Z — вперёд по полёту. Камера и Солнце
      // переведены в них на процессоре (uCam, uSun), иначе точности float не хватает и картинка дрожит
      const gasVert = `
        varying vec3 vP;
        #include <common>
        #include <logdepthbuf_pars_vertex>
        void main() {
          vP = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          #include <logdepthbuf_vertex>
        }
      `;
      const gasFrag = `
        uniform sampler2D uNoise;
        uniform vec3 uCam;
        uniform vec3 uSun;
        uniform float uOpacity;
        uniform float uAge;
        uniform float uSeed;
        uniform float uNoiseScale;
        uniform float uSunGlow;
        uniform float uNight;
        uniform float uBrightness;
        uniform float uErode;
        varying vec3 vP;
        #include <common>
        #include <logdepthbuf_pars_fragment>
        float tex(vec2 p) { return texture2D(uNoise, p).r; }
        // Мягкий сплюснутый диск-тор поперёк оси полёта (плоскость стыка — XY, ось — Z): лёгкая дымка в центре,
        // рваное кольцо газа и радиальные волокна. Плотность уходит в 0 задолго до края коробки — круглого контура нет
        float gas(vec3 p) {
          float flow = uAge * 0.05;
          vec3 q = p * 0.33 * uNoiseScale + vec3(uSeed, uSeed * 0.37, uSeed * 0.71 + flow * 1.5);
          float n = (tex(q.xy + q.z * 0.31) + tex(q.yz + q.x * 0.27) + tex(q.zx * 1.9 + q.y * 0.43)) / 3.0;
          float n2 = tex(q.xy * 2.7 + q.z * 0.6 + 0.37);
          n = clamp((n * 0.7 + n2 * 0.3 - 0.5) * 1.8 + 0.5, 0.0, 1.0);
          float rho = length(p.xy);
          // Волокна: шум по направлению от центра (без шва atan), вытягиваются наружу с возрастом
          vec2 dir = p.xy / max(rho, 1e-4);
          float fib = tex(dir * 1.7 + vec2(uSeed * 0.13, rho * 0.35 - flow * 2.0));
          float rn = rho * (1.0 + (n - 0.5) * 0.55 + (fib - 0.5) * 0.35); // асимметричный рваный радиус
          float zw = 0.10 + 0.10 * rn; // к краю диск чуть толще
          float zz = p.z / zw;
          float ring = exp(-pow((rn - 0.5) / 0.2, 2.0)) * (0.5 + 1.1 * n) * (0.6 + 0.8 * fib);
          float mist = 0.38 * exp(-pow(rn / 0.48, 2.0)) * (0.6 + 0.8 * n); // полупрозрачная дымка в центре
          float outer = 1.0 - smoothstep(0.55, 0.92, rn); // наружу плотность плавно падает ровно в 0
          float body = (ring + mist) * outer * exp(-zz * zz);
          // Старый газ рвётся на клочья и тает неравномерно
          return body * smoothstep(uErode - 0.42, uErode + 0.38, n);
        }
        void main() {
          #include <logdepthbuf_fragment>
          vec3 rd = normalize(vP - uCam);
          // Вход и выход луча из коробки
          vec3 inv = 1.0 / (rd + vec3(1e-6)), t0 = (vec3(-1.0) - uCam) * inv, t1 = (vec3(1.0) - uCam) * inv;
          vec3 a3 = min(t0, t1), b3 = max(t0, t1);
          float ta = max(max(a3.x, max(a3.y, a3.z)), 0.0), tb = min(b3.x, min(b3.y, b3.z));
          if (tb <= ta) discard;
          float dt = (tb - ta) / float(STEPS);
          float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          float mu = dot(rd, uSun);
          float phase = 0.75 + 0.9 * pow(max(mu, 0.0), 4.0); // против Солнца газ светится ярче
          vec3 warm = mix(vec3(1.0, 0.98, 0.95), vec3(1.0, 0.90, 0.76), uSunGlow);
          vec3 cool = mix(vec3(0.80, 0.87, 0.97), vec3(0.50, 0.70, 1.0), uNight);
          vec3 sum = vec3(0.0);
          float tr = 1.0;
          for (int i = 0; i < STEPS; i++) {
            vec3 p = uCam + rd * (ta + (float(i) + dither) * dt);
            float den = gas(p);
            den *= 1.6;
            if (den > 0.002) {
              // Сторона к Солнцу тёплая и яркая, теневая голубая (нормаль сплюснутого диска)
              float lit = clamp(dot(normalize(vec3(p.xy * 0.6, p.z * 2.5 + 0.1)), uSun) * 0.5 + 0.5, 0.0, 1.0);
              vec3 c = mix(cool * 0.85, warm * 1.25, smoothstep(0.50, 1.0, lit)) * phase;
              float al = 1.0 - exp(-den * dt * 1.25);
              sum += tr * al * c;
              tr *= 1.0 - al;
            }
          }
          float o = clamp(uOpacity * uBrightness * 1.75, 0.0, 1.0);
          float al = (1.0 - tr) * o;
          if (al < 0.0015) discard;
          gl_FragColor = vec4(sum * o * 1.25 + (dither - 0.5) / 255.0, al * 0.40);
        }
      `;

      // Слой 3: компактная яркая точка подсветки в центре (billboard, короткое затухание)
      const coreVert = `
        uniform float uCoreSize;
        varying vec2 vUv;
        #include <common>
        #include <logdepthbuf_pars_vertex>
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          mv.xy += position.xy * uCoreSize;
          gl_Position = projectionMatrix * mv;
          #include <logdepthbuf_vertex>
        }
      `;
      const coreFrag = `
        uniform float uOpacity;
        uniform float uNight;
        uniform float uBrightness;
        varying vec2 vUv;
        #include <common>
        #include <logdepthbuf_pars_fragment>
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r2 = dot(p, p);
          float a = (exp(-r2 * 7.0) * 0.85 + exp(-r2 * 40.0) * 0.6) * uOpacity * uBrightness * (1.0 - smoothstep(0.8, 1.0, r2));
          if (a < 0.003) discard;
          vec3 col = mix(vec3(1.0, 0.96, 0.88), vec3(0.88, 0.94, 1.0), uNight * 0.6);
          gl_FragColor = vec4(col, a);
          #include <logdepthbuf_fragment>
        }
      `;

      const gasGeo = new THREE.BoxGeometry(2, 2, 2);
      // Та же карта клубов, что у дыма, но без уменьшенных копий: при шаге луча они дали бы зерно
      this._gasNoise = window.SolidPlumeManager.prototype._noise();
      this._gasNoise.generateMipmaps = false;
      this._gasNoise.minFilter = THREE.LinearFilter;
      const steps = cfg.steps[this.touchUi ? 1 : 0];
      const coreGeo = new THREE.PlaneGeometry(2, 2);
      const shared = this.haloSharedUniforms;
      const makeUniforms = () => ({
        uNoise: { value: this._gasNoise },
        uCam: { value: new THREE.Vector3() },
        uSun: { value: new THREE.Vector3() },
        uOpacity: { value: 0 },
        uAge: { value: 0 },
        uSeed: { value: 0 },
        uNoiseScale: { value: cfg.noiseScale },
        uSunGlow: { value: cfg.sunGlowStrength },
        uNight: shared.uNight,
        uBrightness: shared.uBrightness,
        uErode: { value: 0 }
      });
      const makeMat = (uniforms, vertexShader, fragmentShader, side) =>
        new THREE.ShaderMaterial({
          uniforms,
          vertexShader,
          fragmentShader,
          transparent: true,
          depthWrite: false,
          depthTest: true,
          blending: THREE.AdditiveBlending,
          side
        });

      this.haloGroup = new THREE.Group();
      this.haloGroup.frustumCulled = false;
      this.scene.add(this.haloGroup);
      this.haloPool = [];
      this.activeHalos = [];
      this._haloWarm = 3;
      this._haloTmp = {
        inv: new THREE.Matrix4(),
        rel: new THREE.Matrix4(),
        box: new THREE.Box3(),
        geoBox: new THREE.Box3(),
        v: new THREE.Vector3(),
        zAxis: new THREE.Vector3(0, 0, 1)
      };

      for (let i = 0; i < cfg.poolSize; i++) {
        const group = new THREE.Group();
        group.visible = false;
        group.frustumCulled = false;

        const shellU = makeUniforms();
        const shell = new THREE.Mesh(
          gasGeo,
          new THREE.ShaderMaterial({
            uniforms: shellU,
            defines: { STEPS: steps },
            vertexShader: gasVert,
            fragmentShader: gasFrag,
            transparent: true,
            depthWrite: false,
            side: THREE.BackSide, // камера может оказаться внутри газа
            blending: THREE.CustomBlending, // мягче сложения: над светлыми облаками газ не выгорает в белое пятно
            blendSrc: THREE.OneFactor,
            blendDst: THREE.OneMinusSrcAlphaFactor
          })
        );
        shell.renderOrder = cfg.renderOrder;
        shell.frustumCulled = false;

        const coreU = { uOpacity: { value: 0 }, uNight: shared.uNight, uBrightness: shared.uBrightness, uCoreSize: { value: 0.001 } };
        const core = new THREE.Mesh(coreGeo, makeMat(coreU, coreVert, coreFrag, THREE.DoubleSide));
        core.renderOrder = cfg.renderOrder + 2;
        core.frustumCulled = false;

        group.add(shell, core);
        this.haloGroup.add(group);
        this.haloPool.push({
          group,
          shell,
          core,
          shellU,
          coreU,
          origin: new THREE.Vector3(),
          axis: new THREE.Vector3(0, 0, 1),
          age: 0,
          maxRadiusKm: cfg.maxRadius,
          opacityMul: 1,
          seed: 0
        });
      }
    }

    // Мировая точка плоскости разделения: передняя грань сбрасываемой ступени (+Z ракеты смотрит по lookAt).
    // Вызывать ДО mesh.remove(detachedGroup). Только чтение bounding box — модели и физика не меняются.
    _getSeparationPlanePoint(rootMesh, detachedGroup, fallbackPos, out) {
      const tmp = this._haloTmp;
      out.copy(fallbackPos);
      if (!rootMesh || !detachedGroup || !tmp) return out;
      rootMesh.updateMatrixWorld(true);
      tmp.inv.copy(rootMesh.matrixWorld).invert();
      tmp.box.makeEmpty();
      detachedGroup.traverse((o) => {
        if (!o.isMesh || !o.geometry) return;
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        tmp.rel.multiplyMatrices(tmp.inv, o.matrixWorld);
        tmp.geoBox.copy(o.geometry.boundingBox).applyMatrix4(tmp.rel);
        tmp.box.union(tmp.geoBox);
      });
      if (tmp.box.isEmpty()) return out;
      out.set(0, 0, tmp.box.max.z);
      return rootMesh.localToWorld(out);
    }

    // eventSource — сбрасываемая ступень: одно событие разделения = максимум одно гало
    _spawnVacuumHalo(pos, axis, altKm, eventSource) {
      const cfg = VACUUM_HALO_VFX_CONFIG;
      if (eventSource && eventSource.userData) {
        if (eventSource.userData.vacuumHaloSpawned) return null;
        eventSource.userData.vacuumHaloSpawned = true;
      }
      if (!this.haloPool || !(altKm >= cfg.minAltKm)) return null; // ниже ~30 км — только существующая локальная вспышка
      const smooth = (e0, e1, x) => {
        const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
        return t * t * (3 - 2 * t);
      };
      const soft = smooth(cfg.minAltKm, cfg.transitionAltKm, altKm); // 30–60 км: мягкое появление
      const vac = smooth(cfg.transitionAltKm, cfg.fullAltKm, altKm); // 60–80 км: переход к полному размеру
      if (soft <= 0.001) return null;

      let h = this.haloPool.pop();
      if (!h) {
        // Пул исчерпан — переиспользуем самое старое активное гало
        h = this.activeHalos.shift();
        if (!h) return null;
      }
      h.origin.copy(pos);
      if (axis && axis.lengthSq() > 1e-12) h.axis.copy(axis).normalize();
      else h.axis.set(0, 1, 0);
      h.age = 0;
      h.seed = Math.random() * 17.0;
      const high = smooth(cfg.fullAltKm, cfg.highAltKm, altKm); // 80–100 км: добор до верхнего предела
      h.maxRadiusKm = (cfg.maxRadius + (cfg.highAltMaxRadius - cfg.maxRadius) * high) * (cfg.transitionRadiusMul + (1 - cfg.transitionRadiusMul) * vac);
      h.opacityMul = soft * (cfg.transitionOpacityMul + (1 - cfg.transitionOpacityMul) * vac);
      const pf = this.powerRunning && this._power && this._power.cfg.sepPuff; // «Power»: маленькое читаемое облачко в стыке
      if (pf) {
        h.maxRadiusKm = pf.radiusKm;
        h.opacityMul *= pf.opacityMul;
      }
      h.shellU.uSeed.value = h.seed;
      h.group.position.copy(pos);
      h.group.quaternion.setFromUnitVectors(this._haloTmp.zAxis, h.axis);
      h.group.visible = true;
      this.activeHalos.push(h);
      return h;
    }

    _releaseVacuumHalo(h) {
      h.group.visible = false;
      h.shellU.uOpacity.value = 0;
      h.coreU.uOpacity.value = 0;
      this.haloPool.push(h);
    }

    _resetVacuumHalos() {
      if (!this.activeHalos) return;
      for (const h of this.activeHalos) this._releaseVacuumHalo(h);
      this.activeHalos = [];
    }

    _updateVacuumHaloInstance(h) {
      const cfg = VACUUM_HALO_VFX_CONFIG;
      const K = window.KM_TO_UNITS;
      const p = Math.min(1, h.age / cfg.lifetimeSec);
      const k = cfg.expansionSharpness;
      const expand = (1 - Math.exp(-k * p)) / (1 - Math.exp(-k)); // быстро → медленно

      // Радиус — только физический: издалека гало не раздуваем, с орбиты читается одна искра в центре
      const r0 = Math.min(cfg.initialRadius, h.maxRadiusKm * 0.2);
      const r = Math.max(1e-6, (r0 + (h.maxRadiusKm - r0) * expand) * K);
      const drift = Math.min(r * 0.35, cfg.driftKm * K * (1 - Math.exp(-h.age / cfg.driftTauSec)));
      h.group.position.copy(h.origin).addScaledVector(h.axis, drift);
      h.shell.scale.setScalar(r);
      h.group.updateMatrixWorld(true);
      const inv = this._haloTmp.inv.copy(h.shell.matrixWorld).invert();
      h.shellU.uCam.value.copy(this.camera.position).applyMatrix4(inv);
      h.shellU.uSun.value.copy(this.haloSunDirUniform.value).transformDirection(inv);

      const fadeIn = Math.min(1, h.age / Math.max(1e-3, cfg.fadeInSec));
      const fade = Math.pow(1 - p, cfg.fadeCurve) * fadeIn * fadeIn * (3 - 2 * fadeIn);
      const night = this.haloSharedUniforms.uNight.value;
      const baseOpacity = cfg.dayOpacity + (cfg.nightOpacity - cfg.dayOpacity) * night;
      // Газ разрежается по мере расширения
      const op = (baseOpacity * h.opacityMul * fade) / (1 + cfg.thinning * p * p);
      h.shellU.uOpacity.value = op;
      h.shellU.uAge.value = h.age;
      const late = Math.min(1, Math.max(0, (p - 0.35) / 0.65));
      h.shellU.uErode.value = late * late * (3 - 2 * late) * 0.62;

      const coreT = Math.min(1, h.age / cfg.coreFlashDurationSec);
      h.coreU.uCoreSize.value = cfg.coreRadius * K * (1 + coreT); // искра в мировом масштабе
      h.coreU.uOpacity.value = Math.pow(1 - coreT, 2) * Math.min(1, h.opacityMul * 1.6) * (0.6 + 0.4 * night);
    }

    // ── Тип C: гало высотного перехвата (EXO_INTERCEPT_HALO_CONFIG) — оболочка, вуаль, вспышка, обломки; свой пул ──
    _buildExoHaloPool() {
      const cfg = EXO_INTERCEPT_HALO_CONFIG;
      const shared = this.haloSharedUniforms;
      const noise = this._gasNoise;
      // Сфера с мягким краем: прозрачность падает в 0 ДО силуэта (rim · smoothstep(0, 0.34, n·v)), центр слегка
      // затянут дымкой, плотность рвёт многочастотный шум и радиальные волокна, газ разрежается с расширением
      // Светящийся рассеивающий газ (по фото перехвата): ровная сфера без смещения вершин, аддитивное смешивание
      // (фон не затемняется), только мягкая модуляция яркости шумом — без «кратеров», бугров и линии сферы
      const vert = `
        uniform float uRag, uSeed;
        varying vec3 vN, vV, vL;
        #include <common>
        #include <logdepthbuf_pars_vertex>
        void main() {
          vL = normalize(position); // локальное направление: из него — объёмный декартов шум без полюсов
          vec3 g = vL * 3.1 + uSeed;
          float lump = sin(g.x + 1.7 * sin(g.y * 1.3)) * sin(g.y * 1.2 + 1.5 * sin(g.z)) + 0.55 * sin(g.z * 2.3 + g.x * 1.9) * sin(g.x * 2.1 - g.y * 2.6);
          vec4 wp = modelMatrix * vec4(position * (1.0 + 0.17 * uRag * lump), 1.0);
          vN = normalize(mat3(modelMatrix) * normal);
          vV = cameraPosition - wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
          #include <logdepthbuf_vertex>
        }`;
      const frag = `
        uniform sampler2D uNoise;
        uniform vec3 uSunDir;
        uniform float uOpacity, uT, uSeed, uMist, uNight, uBrightness, uSunGlow, uDay, uVeil, uEarthR;
        uniform float uCap, uOverLitMul, uLimbMul, uLimbH, uUnderMul, uRag, uRing;
        uniform vec3 uSphereCenter;
        varying vec3 vN, vV, vL;
        #include <common>
        #include <logdepthbuf_pars_fragment>
        float tex(vec2 p) { return texture2D(uNoise, p).r; }
        void main() {
          #include <logdepthbuf_fragment>
          vec3 n = normalize(vN), v = normalize(vV);
          float ndv = clamp(abs(dot(n, v)), 0.0, 1.0);
          // Только декартов многочастотный шум по трём плоскостям (как объёмный fBm): ни угла, ни полюса, ни дыр
          vec3 q = vL * 1.3 + vec3(uSeed, uSeed * 0.37, uSeed * 0.71) + uT * 0.04;
          // 2 октавы, по три плоскости каждая: мягкие газовые пряди без дыр (контраст только по яркости)
          float o1 = (tex(q.xy) + tex(q.yz + 0.31) + tex(q.zx + 0.67)) / 3.0;
          float o2 = (tex(q.xy * 2.3 + 0.13) + tex(q.yz * 2.3 + 0.52) + tex(q.zx * 2.3 + 0.91)) / 3.0;
          float softFbm = clamp((0.65 * o1 + 0.35 * o2 - 0.5) * 2.5 + 0.5, 0.0, 1.0);
          float cloudMod = mix(0.66, 1.0, softFbm);
          float prof;
          if (uVeil > 0.5) {
            // Вуаль: степенной спад, у кромки сферы почти гауссово в 0
            prof = pow(ndv, 3.4);
          } else {
            // Оболочка: без кольца; яркость растёт к центру силуэта, край обнулён широким smoothstep (в квадрате — мягче)
            float edgeFade = smoothstep(0.0, 0.72, ndv);
            float centerFill = 0.55 + uMist * (1.0 - 0.35 * uT); // светящийся пар внутри, к концу жизни слабее
            // Едва заметная волна расширения внутри силуэта (уходит наружу с t), у кромки её гасит edgeFade²
            float wave = 0.94 + 0.06 * sin((ndv + uT * 0.8) * 11.0 + uSeed);
            prof = edgeFade * edgeFade * mix(0.45, 1.0, ndv) * centerFill * wave;
          }
          // «Хец-2»: облако рваное — клочья и провалы вместо гладкого полукруга
          prof *= mix(1.0, 0.45 + 1.1 * softFbm, uRag);
          if (uRing > 0.5) {
            // Газовый ореол: прозрачная середина, мягкое уплотнение по фронту и растворение в ноль у силуэта
            float front = exp(-pow((ndv - 0.45) / 0.26, 2.0));
            prof = uVeil > 0.5 ? pow(ndv, 2.6) : smoothstep(0.0, 0.42, ndv) * (0.34 + 0.22 * ndv + 0.42 * front * (1.0 - 0.45 * uT));
            cloudMod = mix(0.86, 1.0, softFbm);
          }
          // Чуть плотнее в сторону суммарного импульса (локальная ось Y группы), туда же летят обломки
          prof *= 1.0 + 0.25 * vL.y;
          // Чистый серебристо-голубой / молочно-белый; со стороны Солнца лишь деликатный опаловый отлив (≤ 0.15)
          float lit = smoothstep(0.0, 0.9, dot(n, uSunDir));
          // Оболочка: молочно-белая в глубине, к краю холодная серебристо-голубая; вуаль — молочно-голубая дымка
          vec3 cool = uVeil > 0.5 ? vec3(0.74, 0.85, 1.0) : mix(vec3(0.74, 0.85, 1.0), vec3(0.95, 0.97, 1.0), smoothstep(0.2, 0.85, ndv));
          vec3 col = mix(cool, vec3(1.0, 0.96, 0.9), 0.14 * lit * uSunGlow);
          // Где за газом освещённая Земля/облака (луч из камеры упирается в дневную сторону) — аддитив слабее,
          // чтобы не выбивать облака в белое; на чёрном космосе — полная сила
          vec3 rd = -v, oc = cameraPosition - uSphereCenter;
          float bq = dot(oc, rd), hq = bq * bq - (dot(oc, oc) - uEarthR * uEarthR);
          float overLit = 0.0, limb = 0.0;
          if (hq > 0.0) {
            float th = -bq - sqrt(hq);
            if (th > 0.0) {
              vec3 hp = normalize(oc + rd * th);
              overLit = smoothstep(-0.05, 0.35, dot(hp, uSunDir)) * smoothstep(0.0, 0.03, hq / (uEarthR * uEarthR)); // мягко у лимба
            }
          }
          if (bq < 0.0) {
            // Луч мимо Земли: высота его ближайшей точки над поверхностью; 0…uLimbH — светящийся дневной лимб
            vec3 tp = oc - rd * bq;
            float hT = length(tp) - uEarthR;
            limb = (1.0 - smoothstep(0.0, uLimbH, max(hT, 0.0))) * smoothstep(-0.2, 0.3, dot(normalize(tp), uSunDir)) * (1.0 - overLit);
          }
          if (uRing > 0.5) limb *= smoothstep(0.0, 0.035, -bq / uEarthR); // без ступеньки на уровне глаз
          // Сцена плоская: видимая дневная Земля и полоса лимба лежат там, где луч из камеры уходит ниже горизонтали
          // (с орбиты горизонт на 4–8° ниже) — там аддитивный газ тоже приглушаем, на тёмном космосе выше — полная сила
          float slope = rd.y / max(length(rd.xz), 1e-3);
          overLit = max(overLit, smoothstep(-0.02, -0.09, slope) * smoothstep(-0.1, 0.25, uSunDir.y));
          // Нижняя полусфера газа (нормаль к центру Земли) над яркой поверхностью/лимбом — ещё мягче
          float under = smoothstep(0.0, 0.7, -dot(n, normalize(vV + cameraPosition - uSphereCenter))) * max(overLit, limb);
          float a = prof * cloudMod * uOpacity * uBrightness * mix(uDay, 1.0, uNight);
          a *= mix(1.0, uOverLitMul, overLit) * mix(1.0, uLimbMul, limb) * mix(1.0, uUnderMul, under);
          a = min(a, uCap);
          if (a < 0.002) discard;
          gl_FragColor = vec4(col * a, a); // премультипликация для экранного смешивания
        }`;
      const coreVert = `
        uniform float uCoreSize;
        varying vec2 vUv;
        #include <common>
        #include <logdepthbuf_pars_vertex>
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          mv.xy += position.xy * uCoreSize;
          gl_Position = projectionMatrix * mv;
          #include <logdepthbuf_vertex>
        }`;
      const coreFrag = `
        uniform float uOpacity;
        varying vec2 vUv;
        #include <common>
        #include <logdepthbuf_pars_fragment>
        void main() {
          #include <logdepthbuf_fragment>
          vec2 p = vUv * 2.0 - 1.0;
          float r2 = dot(p, p);
          float a = (exp(-r2 * 6.0) * 0.8 + exp(-r2 * 45.0) * 0.7) * uOpacity * (1.0 - smoothstep(0.7, 1.0, r2));
          if (a < 0.003) discard;
          gl_FragColor = vec4(vec3(0.86, 0.93, 1.0) * a, a); // холодная бело-голубая ионизация
        }`;
      const sphere = new THREE.SphereGeometry(1, 40, 24);
      const plane = new THREE.PlaneGeometry(2, 2);
      const blend = { transparent: true, depthWrite: false, depthTest: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };
      const gasU = () => ({
        uNoise: { value: noise },
        uSunDir: this.haloSunDirUniform, // живая ссылка на atmosphereUniforms.uSunDir
        uOpacity: { value: 0 },
        uT: { value: 0 },
        uSeed: { value: 0 },
        uMist: { value: 0.2 },
        uRag: { value: 0 },
        uRing: { value: 0 },
        uNight: shared.uNight,
        uBrightness: { value: cfg.brightnessScale },
        uSunGlow: { value: cfg.sunGlowStrength },
        uDay: { value: cfg.dayOpacityMul },
        uVeil: { value: 0 },
        uCap: { value: cfg.alphaCap.shell },
        uOverLitMul: { value: cfg.overLitMul },
        uLimbMul: { value: cfg.limbMul },
        uLimbH: { value: cfg.limbKm * window.KM_TO_UNITS },
        uUnderMul: { value: cfg.underMul },
        uSphereCenter: this.atmosphereUniforms.uSphereCenter, // живая ссылка: центр Земли
        uEarthR: this.atmosphereUniforms.uEarthRadius
      });

      // Обломки: один общий THREE.Points на весь пул, у каждого события свой отрезок
      const D = cfg.debris;
      const nPts = cfg.poolSize * D.count;
      const dg = new THREE.BufferGeometry();
      dg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(nPts * 3), 3)); // место события
      const aVel = new THREE.Float32BufferAttribute(new Float32Array(nPts * 4), 4); // скорость (ед./с), время рождения
      const aLife = new THREE.Float32BufferAttribute(new Float32Array(nPts * 4), 4); // срок жизни, случайное, размер, яркость (<0 — холодный)
      aVel.setUsage(THREE.DynamicDrawUsage);
      aLife.setUsage(THREE.DynamicDrawUsage);
      dg.getAttribute('position').setUsage(THREE.DynamicDrawUsage);
      dg.setAttribute('aVel', aVel);
      dg.setAttribute('aLife', aLife);
      this.exoDebrisU = { uClock: { value: 0 }, uPx: { value: 1000 }, uSize: { value: D.sizeKm * window.KM_TO_UNITS }, uDrag: { value: D.dragSec }, uMinPx: { value: D.minPx }, uG: { value: 0.00981 * window.KM_TO_UNITS }, uNight: shared.uNight, uBrightness: { value: cfg.brightnessScale }, uA2V: { value: 1 }, uTrail: { value: 0.3 } };
      const debris = new THREE.Points(
        dg,
        new THREE.ShaderMaterial({
          uniforms: this.exoDebrisU,
          vertexShader: `
            attribute vec4 aVel; attribute vec4 aLife;
            uniform float uClock, uPx, uSize, uDrag, uMinPx, uA2V, uG;
            varying vec3 vC; varying float vA, vBig;
            #include <common>
            #include <logdepthbuf_pars_vertex>
            void main() {
              float age = uClock - aVel.w, t = age / max(aLife.x, 1e-3);
              vBig = 0.0;
              if (t < 0.0 || t >= 1.0 || aLife.x <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
              float cls = floor(aLife.y);
              if (cls >= 4.0) { // обычная игра: 4 искра и 5 крупный фрагмент в разреженном воздухе, 6 и 7 — в вакууме
                float vac = step(6.0, cls), big = mod(cls, 2.0);
                float tau = mix(mix(0.8, 2.4, big), 40.0, vac);
                float k = 1.0 - exp(-age / tau);
                vec3 gp = position + aVel.xyz * tau * k; // линейное сопротивление воздуха
                gp.y -= uG * tau * (age - tau * k); // и тяготение: дуга вниз
                vec4 gv = viewMatrix * vec4(gp, 1.0);
                gl_Position = projectionMatrix * gv;
                float gpx = uSize * aLife.z * uPx / max(-gv.z, 1e-5);
                // uSize (60 м) — размер светящейся точки, а не куска. Настоящий осколок 1–2 м, гало шире его в тысячи раз: точка гаснет по настоящему размеру
                float far = smoothstep(0.15, 1.2, gpx * mix(0.0167, 0.0333, big));
                if (far <= 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
                gl_PointSize = big > 0.5 ? clamp(gpx, mix(1.0, 2.2, far), 3.0) : clamp(gpx, mix(1.0, 1.5, far), 2.2);
                vec3 white = vec3(1.0, 0.98, 0.92), gold = vec3(1.0, 0.80, 0.34), orange = vec3(1.0, 0.45, 0.10), red = vec3(0.78, 0.11, 0.03);
                if (big > 0.5) vC = 0.84 * mix(mix(mix(white, gold, smoothstep(0.08, 0.28, t)), orange, smoothstep(0.3, 0.55, t)), red, smoothstep(0.55, 0.85, t)); // остывание
                else vC = mix(mix(vec3(0.95, 0.96, 1.0), vec3(1.0, 0.74, 0.4), smoothstep(0.05, 0.4, t)), vec3(0.7, 0.3, 0.12), smoothstep(0.55, 1.0, t));
                vA = (1.0 - smoothstep(big > 0.5 ? 0.68 : 0.25, 1.0, t)) * smoothstep(0.0, 0.03, age) * abs(aLife.w) * mix(0.65, 1.0, big) * far;
                vBig = big;
                #include <logdepthbuf_vertex>
                return;
              }
              vec3 wp = position + aVel.xyz * uDrag * (1.0 - exp(-age / uDrag)); // разлёт с торможением, медленнее газа
              vec4 mv = viewMatrix * vec4(wp, 1.0);
              gl_Position = projectionMatrix * mv;
              // Перспектива: размер ∝ 1/дистанция; меньше пикселя — не раздуваем, а гасим яркость
              float px = uSize * aLife.z * uPx / max(-mv.z, 1e-5);
              gl_PointSize = clamp(px, uMinPx, 3.0 + 2.5 * aLife.z); // вблизи — мелкие искры, не боке
              float cold = step(aLife.w, 0.0), peak = abs(aLife.w);
              // Горячие: бело-голубой / ярко-белый → тёпло-янтарный → тусклый; холодные — бледно-серебристые до конца
              float a2 = step(1.5, aLife.y);
              vec3 c0 = mix(vec3(0.88, 0.94, 1.0), vec3(1.0, 0.98, 0.94), fract(aLife.y));
              vec3 hot = mix(mix(c0, vec3(1.0, 0.74, 0.4), smoothstep(0.18, 0.5, t)), vec3(0.55, 0.46, 0.38), smoothstep(0.55, 0.95, t));
              vC = mix(hot, mix(vec3(0.8, 0.85, 0.92), vec3(0.62, 0.66, 0.72), t), cold);
              // Отчётливо видны первую половину жизни, затем плавно гаснут (холодные тусклее, но дольше)
              vA = (1.0 - smoothstep(mix(0.55, 0.65, cold), 1.0, t)) * smoothstep(0.0, 0.01, t) * peak * mix(1.0, 0.7, cold);
              if (a2 > 0.5) {
                // «Хец-2»: бело-золотое ядро → янтарь у самых быстрых → остывание в серебристо-серый
                float fast = smoothstep(0.3, 0.85, length(aVel.xyz) / uA2V);
                vC = mix(vec3(1.0, 0.92, 0.72), mix(vec3(1.0, 0.80, 0.52), vec3(1.0, 0.52, 0.18), fast), smoothstep(0.03, 0.2, t));
                vC = mix(vC, vec3(0.6, 0.63, 0.68), smoothstep(0.55, 0.92, t));
                vA *= mix(0.3, 1.0, smoothstep(0.0, 0.5, age)); // в первый миг не слипается в белый комок
              }
              #include <logdepthbuf_vertex>
            }`,
          fragmentShader: `
            uniform float uBrightness;
            varying vec3 vC; varying float vA, vBig;
            #include <common>
            #include <logdepthbuf_pars_fragment>
            void main() {
              #include <logdepthbuf_fragment>
              vec2 p = gl_PointCoord * 2.0 - 1.0;
              float r2 = dot(p, p);
              float a = vA * uBrightness * exp(-r2 * 2.5);
              if (a < 0.004) discard;
              gl_FragColor = vec4(vC * a, a);
            }`,
          ...blend,
          blending: THREE.AdditiveBlending
        })
      );
      debris.frustumCulled = false;
      debris.renderOrder = cfg.renderOrder + 2;
      debris.visible = false;
      this.scene.add(debris);
      this.exoDebris = debris;
      this.exoClock = 0;

      // Короткие тонкие газо-дымовые следы за основными осколками «Хец-2»: по отрезку на осколок
      const nTr = cfg.poolSize * cfg.arrow2.trails * 2;
      const tg = new THREE.BufferGeometry();
      for (const [name, size] of [['position', 3], ['aVel', 4], ['aEnd', 1]]) {
        const at = new THREE.Float32BufferAttribute(new Float32Array(nTr * size), size);
        at.setUsage(THREE.DynamicDrawUsage);
        tg.setAttribute(name, at);
      }
      const trails = new THREE.LineSegments(
        tg,
        new THREE.ShaderMaterial({
          uniforms: this.exoDebrisU,
          vertexShader: `
            attribute vec4 aVel; attribute float aEnd;
            uniform float uClock, uDrag, uTrail, uA2V;
            varying vec3 vC; varying float vA;
            #include <common>
            #include <logdepthbuf_pars_vertex>
            void main() {
              float age = uClock - aVel.w, back = max(0.0, age - aEnd * uTrail * (0.4 + length(aVel.xyz) / uA2V));
              vec3 wp = position + aVel.xyz * uDrag * (1.0 - exp(-back / uDrag));
              gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
              float live = step(0.0001, dot(aVel.xyz, aVel.xyz)) * step(0.0, age);
              vC = mix(vec3(1.0, 0.78, 0.5), vec3(0.62, 0.66, 0.72), smoothstep(0.2, 0.9, age));
              vA = live * (1.0 - aEnd) * 0.6 * (1.0 - smoothstep(0.7, 2.2, age));
              #include <logdepthbuf_vertex>
            }`,
          fragmentShader: `
            uniform float uBrightness;
            varying vec3 vC; varying float vA;
            #include <common>
            #include <logdepthbuf_pars_fragment>
            void main() {
              #include <logdepthbuf_fragment>
              float a = vA * uBrightness;
              if (a < 0.004) discard;
              gl_FragColor = vec4(vC, a);
            }`,
          ...blend,
          blending: THREE.NormalBlending
        })
      );
      trails.frustumCulled = false;
      trails.renderOrder = cfg.renderOrder + 1.5;
      trails.visible = false;
      this.scene.add(trails);
      this.exoTrails = trails;

      this.exoGroup = new THREE.Group();
      this.scene.add(this.exoGroup);
      this.exoPool = [];
      this.activeExo = [];
      for (let i = 0; i < cfg.poolSize; i++) {
        const group = new THREE.Group();
        group.visible = false;
        const shellU = gasU();
        const veilU = gasU();
        veilU.uVeil.value = 1;
        veilU.uCap.value = cfg.alphaCap.veil;
        // Экранное смешивание (src + dst·(1 − src)): на тёмном космосе газ светится почти как при сложении,
        // а над светлым лимбом и облаками добавка стремится к нулю — белого выжженного пятна быть не может
        const glow = { ...blend, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor };
        const veil = new THREE.Mesh(sphere, new THREE.ShaderMaterial({ uniforms: veilU, vertexShader: vert, fragmentShader: frag, side: THREE.FrontSide, ...glow }));
        const shell = new THREE.Mesh(sphere, new THREE.ShaderMaterial({ uniforms: shellU, vertexShader: vert, fragmentShader: frag, side: THREE.FrontSide, ...glow }));
        const coreU = { uOpacity: { value: 0 }, uCoreSize: { value: 0.001 } };
        const core = new THREE.Mesh(plane, new THREE.ShaderMaterial({ uniforms: coreU, vertexShader: coreVert, fragmentShader: coreFrag, side: THREE.DoubleSide, ...blend, blending: THREE.AdditiveBlending }));
        veil.renderOrder = cfg.renderOrder;
        shell.renderOrder = cfg.renderOrder + 0.5;
        core.renderOrder = cfg.renderOrder + 3;
        for (const m of [veil, shell, core]) m.frustumCulled = false;
        group.add(veil, shell, core);
        this.exoGroup.add(group);
        this.exoPool.push({ i, group, veil, shell, core, veilU, shellU, coreU, origin: new THREE.Vector3(), dir: new THREE.Vector3(0, 1, 0), age: 0, p: {} });
      }
      // Обычная игра: полый газовый фронт, экранное сложение — космос и осколки видны насквозь, светлый лимб не выжигается
      const ringFrag = `
        uniform sampler2D uNoise;
        uniform vec3 uSunDir, uSphereCenter;
        uniform float uOpacity, uFade, uT, uSeed, uEarthR, uLimbH, uLimbMul;
        varying vec3 vN, vV, vL;
        #include <common>
        #include <logdepthbuf_pars_fragment>
        vec3 tri(vec3 p) { return (texture2D(uNoise, p.xy).rgb + texture2D(uNoise, p.yz + 0.31).rgb + texture2D(uNoise, p.zx + 0.67).rgb) / 3.0; }
        void main() {
          #include <logdepthbuf_fragment>
          float ndv = clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0);
          float rho = sqrt(1.0 - ndv * ndv); // 0 — центр, 1 — силуэт
          vec3 q = vL * 0.55 + vec3(uSeed, uSeed * 0.37, uSeed * 0.71);
          float n1 = clamp((tri(q + uT * 0.05).r - 0.5) * 2.6 + 0.5, 0.0, 1.0);
          float n2 = clamp((tri(q * 2.7 - uT * 0.08).r - 0.5) * 2.6 + 0.5, 0.0, 1.0);
          float fbm = 0.65 * n1 + 0.35 * n2;
          float x = rho + (fbm - 0.5) * 0.34; // фронт неровный, как рассеивающийся газ
          float w = (x < 0.68 ? 0.21 : 0.15) * (1.0 + 0.5 * uT); // изнутри нарастает мягко, наружу растворяется
          float front = exp(-pow((x - 0.68) / w, 2.0)) * (0.4 + 0.75 * fbm);
          float a = mix(${cfg.game.centerAlpha.toFixed(3)}, ${cfg.game.peakAlpha.toFixed(3)}, min(front, 1.0));
          a *= (1.0 - smoothstep(0.72, 0.985, rho)) * uOpacity; // ноль до силуэта: границы нет
          // Над дневной полосой атмосферы и Землёй газ плавно слабеет: высота ближайшей к Земле точки луча, без ступеньки
          vec3 rd = -normalize(vV), oc = cameraPosition - uSphereCenter;
          vec3 tp = oc + rd * max(-dot(oc, rd), 0.0);
          float hT = length(tp) - uEarthR;
          a *= mix(1.0, uLimbMul, (1.0 - smoothstep(0.0, uLimbH, max(hT, 0.0))) * smoothstep(-0.2, 0.3, dot(normalize(tp), uSunDir)));
          if (a < 0.001) discard; // по форме, до затухания: край не съедается внутрь
          a *= uFade; // затухание — последним множителем: всё облако тает равномерно
          gl_FragColor = vec4(vec3(0.722, 0.863, 1.0) * a, a); // #b8dcff, премультипликация для экранного смешивания
        }`;
      for (const h of this.exoPool) {
        const u = h.ringU = { uNoise: { value: noise }, uOpacity: { value: 0 }, uFade: { value: 1 }, uT: { value: 0 }, uSeed: { value: 0 }, uRag: { value: 0.35 },
          uSunDir: this.haloSunDirUniform, uSphereCenter: this.atmosphereUniforms.uSphereCenter, uEarthR: this.atmosphereUniforms.uEarthRadius,
          uLimbH: { value: cfg.limbKm * window.KM_TO_UNITS }, uLimbMul: { value: cfg.limbMul } };
        const m = h.ring = new THREE.Mesh(sphere, new THREE.ShaderMaterial({ uniforms: u, vertexShader: vert, fragmentShader: ringFrag, side: THREE.FrontSide, ...blend, blendDst: THREE.OneMinusSrcColorFactor }));
        m.renderOrder = cfg.renderOrder + 0.5;
        m.frustumCulled = false;
        m.visible = false;
        h.group.add(m);
      }
      this._exoQ = new THREE.Quaternion();
      this._exoY = new THREE.Vector3(0, 1, 0);
    }

    // Значение из таблицы по высоте: плавно (smoothstep) между опорными точками
    _exoAt(table, altKm) {
      const A = EXO_INTERCEPT_HALO_CONFIG.alt;
      if (altKm <= A[0]) return table[0];
      for (let i = 1; i < A.length; i++) {
        if (altKm <= A[i]) {
          const x = (altKm - A[i - 1]) / (A[i] - A[i - 1]);
          return table[i - 1] + (table[i] - table[i - 1]) * x * x * (3 - 2 * x);
        }
      }
      return table[table.length - 1];
    }

    // Гало перехвата в точке встречи: мировая точка фиксирована; impulse — направление суммарного импульса (или null)
    // Обычная игра: перехват «Хец» на большой высоте — один стиль (ореол и осколки)
    _useGameHalo(sysId, altKm) {
      return this._simFxOn() && !!this.exoPool && (sysId === 'arrow-3') && altKm >= EXO_INTERCEPT_HALO_CONFIG.game.minAltKm;
    }

    _spawnExoInterceptHalo(pos, impulse, sysId, ic = null, threat = null) {
      const cfg = EXO_INTERCEPT_HALO_CONFIG;
      const altKm = pos.y / window.KM_TO_UNITS;
      const gameFx = this._useGameHalo(sysId, altKm);
      if (!this.exoPool || sysId !== 'arrow-3' || (altKm < cfg.minAltKm && !gameFx)) return;
      const strength = gameFx ? Math.max(0.85, this._exoAt(cfg.strength, altKm)) : this._exoAt(cfg.strength, altKm);
      if (strength < 0.01) return;
      let h = this.exoPool.pop();
      if (!h) {
        h = this.activeExo.shift(); // пул исчерпан — самое старое событие
        if (!h) return;
      }
      const sm = (a, b, x) => {
        const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
        return k * k * (3 - 2 * k);
      };
      const P = h.p;
      P.strength = strength;
      P.shellMax = this._exoAt(cfg.shellMaxKm, altKm);
      P.shellLife = this._exoAt(cfg.shellLifeSec, altKm);
      P.veilMax = this._exoAt(cfg.veilMaxKm, altKm);
      P.veilLife = this._exoAt(cfg.veilLifeSec, altKm);
      P.coreR = cfg.coreFlash.radiusKm + (cfg.coreFlash.radiusHighKm - cfg.coreFlash.radiusKm) * sm(60, 110, altKm);
      P.stretch = impulse ? 1 + (cfg.veil.stretchMax - 1) * (0.5 + 0.5 * sm(40, 100, altKm)) : 1;
      P.debrisVmax = cfg.debris.speedKmS[1] + (cfg.debris.speedHighKmS[1] - cfg.debris.speedKmS[1]) * sm(60, 100, altKm);
      const A2 = sysId === 'arrow-2' ? cfg.arrow2 : null;
      P.shellInit = cfg.shell.initialRadiusKm;
      P.veilInit = cfg.veil.initialRadiusKm;
      P.shellPow = cfg.shell.expandPow;
      P.veilPow = cfg.veil.expandPow;
      P.coreFade = cfg.coreFlash.fadeSec;
      P.drift = 0;
      P.driftTau = 1;
      P.sizeFollow = A2 ? 0.55 : 0.6;
      P.frameMul = !A2 && sysId === 'arrow-3' ? 0.66 : 1; // «Хец-3»: гало занимает в кадре столько же, сколько раньше
      // «Хец-3» в вакууме: газ расширяется по инерции почти равномерно, без резкого «тормоза» на первой секунде
      P.vac = !A2 && sysId === 'arrow-3';
      if (P.vac) {
        P.shellPow = P.veilPow = cfg.vacuum.expandPow;
        P.coreFade = cfg.vacuum.coreFadeSec;
      }
      if (A2) {
        P.shellMax = A2.shellMaxKm;
        P.shellLife = A2.shellLifeSec;
        P.veilMax = A2.veilMaxKm;
        P.veilLife = A2.veilLifeSec;
        P.shellInit = A2.shellMaxKm * A2.initFrac;
        P.veilInit = A2.veilMaxKm * A2.initFrac;
        P.shellPow = P.veilPow = A2.expandPow;
        P.coreR = A2.coreKm;
        P.coreFade = A2.coreFadeSec;
        P.drift = impulse ? A2.driftKm : 0;
        P.driftTau = A2.driftTauSec;
        P.debrisVmax = A2.debrisKmS[1];
      }
      h.shellU.uRag.value = h.veilU.uRag.value = A2 && !gameFx ? A2.rag : 0;
      h.shellU.uRing.value = h.veilU.uRing.value = 0;
      h.ring.visible = gameFx;
      h.ringU.uSeed.value = Math.random() * 17;
      P.game = gameFx;
      if (gameFx) {
        const G = cfg.game;
        const isCompact = sysId === 'arrow-2' || sysId === 'davids-sling';
        const T = isCompact ? G.arrow2 : G.arrow3;
        P.shellMax = isCompact ? T.radiusKm : this._exoAt(cfg.shellMaxKm, altKm) * T.radiusMul;
        P.veilMax = P.shellMax;
        P.shellLife = P.veilLife = T.lifeSec;
        P.coreR = isCompact ? 0.16 : 0.3;
        P.vac = false;
        P.frameMul = 1;
        P.drift = 0;
      }
      h.origin.copy(pos);
      if (impulse && impulse.lengthSq() > 1e-12) h.dir.copy(impulse).normalize();
      else h.dir.set(0, 1, 0);
      h.age = 0;
      h.group.position.copy(pos);
      h.group.quaternion.copy(this._exoQ.setFromUnitVectors(this._exoY, h.dir));
      h.shellU.uSeed.value = Math.random() * 17;
      h.veilU.uSeed.value = Math.random() * 17;
      h.shellU.uMist.value = cfg.shell.mist;
      h.veilU.uMist.value = cfg.veil.mist;
      h.group.visible = true;
      this.activeExo.push(h);
      this._startExoDolly(h, pos);
      if (gameFx) {
        this._gameDebris(h, pos, impulse, altKm, ic, threat);
        return;
      }

      // Обломки: часть конусом по импульсу, остальные почти сферически; без торможения
      const D = cfg.debris;
      const k = sm(D.fromAltKm[0], D.fromAltKm[1], altKm);
      const g = this.exoDebris.geometry;
      const pa = g.getAttribute('position');
      const va = g.getAttribute('aVel');
      const la = g.getAttribute('aLife');
      const base = h.i * D.count;
      const n = Math.round(D.count * k);
      const hiK = sm(60, 100, altKm);
      const vLo = D.speedKmS[0] + (D.speedHighKmS[0] - D.speedKmS[0]) * hiK;
      const vHi = D.speedKmS[1] + (D.speedHighKmS[1] - D.speedKmS[1]) * hiK;
      const U = window.KM_TO_UNITS;
      const lifeA = D.lifeSec[0] + (D.lifeHighSec[0] - D.lifeSec[0]) * hiK;
      const lifeB = D.lifeSec[1] + (D.lifeHighSec[1] - D.lifeSec[1]) * hiK;
      const d = this._haloTmp.v;
      for (let j = 0; j < D.count; j++) {
        const idx = base + j;
        if (j >= n) {
          la.setXYZW(idx, 0, 0, 1, 1);
          continue;
        }
        d.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
        if (d.lengthSq() < 1e-4) d.set(0, 1, 0);
        d.normalize();
        if (A2) d.addScaledVector(h.dir, 0.28).normalize(); // неравномерный 3D-веер со смещением по импульсу
        if (A2 && A2.bundles) {
          // пучки: направление пучка по равномерному вееру, внутри — узкий разброс
          const b = j % A2.bundles;
          const y = 1 - (2 * (b + 0.5)) / A2.bundles;
          const hr = Math.sqrt(1 - y * y);
          d.multiplyScalar(0.16);
          d.x += Math.cos(b * 2.4 + h.shellU.uSeed.value) * hr;
          d.y += y;
          d.z += Math.sin(b * 2.4 + h.shellU.uSeed.value) * hr;
          d.normalize();
        }
        const cone = impulse && Math.random() < D.coneShare * (A2 ? 0.5 : 1);
        if (cone) d.multiplyScalar(0.45).add(h.dir).normalize();
        const sp = (A2 ? A2.debrisKmS[0] * 0.5 + (A2.debrisKmS[1] - A2.debrisKmS[0] * 0.5) * Math.pow(Math.random(), 1.5) * (Math.random() < 0.12 ? 1.4 : 1) : vLo + (vHi - vLo) * Math.random()) * U * (cone ? D.coneSpeedMul : impulse ? 0.85 : 1);
        pa.setXYZ(idx, pos.x, pos.y, pos.z);
        va.setXYZW(idx, d.x * sp, d.y * sp, d.z * sp, this.exoClock);
        const rs = Math.random();
        const size = D.sizeMul[0] + (D.sizeMul[1] - D.sizeMul[0]) * rs * rs;
        const peak = D.peakMul[0] + (D.peakMul[1] - D.peakMul[0]) * Math.random();
        la.setXYZW(idx, A2 ? A2.debrisLifeSec[0] + (A2.debrisLifeSec[1] - A2.debrisLifeSec[0]) * Math.random() : lifeA + (lifeB - lifeA) * Math.random(), (A2 ? 2 : 0) + Math.random() * 0.999, size, Math.random() < D.coldShare ? -peak : peak);
        if (A2 && j < A2.trails) {
          const tr = this.exoTrails.geometry;
          for (let e = 0; e < 2; e++) {
            const v = (h.i * A2.trails + j) * 2 + e;
            tr.getAttribute('position').setXYZ(v, pos.x, pos.y, pos.z);
            tr.getAttribute('aVel').setXYZW(v, d.x * sp, d.y * sp, d.z * sp, this.exoClock);
            tr.getAttribute('aEnd').setX(v, e);
          }
        }
      }
      if (A2) {
        const tr = this.exoTrails.geometry;
        tr.getAttribute('position').needsUpdate = tr.getAttribute('aVel').needsUpdate = tr.getAttribute('aEnd').needsUpdate = true;
        this.exoDebrisU.uA2V.value = A2.debrisKmS[1] * U;
        this.exoDebrisU.uTrail.value = A2.trailSec;
        this.exoTrails.visible = true;
      }
      pa.needsUpdate = va.needsUpdate = la.needsUpdate = true;
      this.exoDebrisDeath = Math.max(this.exoDebrisDeath || 0, this.exoClock + D.lifeHighSec[1]);
      this.exoDebris.visible = n > 0 || this.exoDebris.visible;
    }

    // Осколки с учётом импульса столкновения: большая часть уходит широким конусом по общей скорости, остальные — в стороны
    _gameDebris(h, pos, impulse, altKm, ic, threat) {
      const cfg = EXO_INTERCEPT_HALO_CONFIG;
      const G = cfg.game;
      const D = cfg.debris;
      const U = window.KM_TO_UNITS;
      const g = this.exoDebris.geometry;
      const pa = g.getAttribute('position');
      const va = g.getAttribute('aVel');
      const la = g.getAttribute('aLife');
      const cm = this._exoVcm || (this._exoVcm = new THREE.Vector3()); // скорость центра масс, км/с
      cm.set(0, 0, 0);
      if (threat && threat.currentPos) {
        cm.copy(this._threatPosAt(threat, Math.min(1, threat.t + 0.002))).sub(threat.currentPos);
        if (cm.lengthSq() > 1e-16) cm.normalize().multiplyScalar((threat.currentSpeedKmS || 2) * G.targetMass);
      }
      if (ic && ic.velDir) cm.addScaledVector(ic.velDir, ic.currentSpeedKmS || 2);
      cm.divideScalar(G.targetMass + 1);
      if (cm.lengthSq() < 1e-6 && impulse) cm.copy(impulse).normalize();
      const along = Math.min(1.6, cm.length()); // км/с в кадре: дальше обломки всё равно не видны
      cm.normalize();
      const vac = Math.min(1, Math.max(0, (altKm - 55) / 25));
      const d = this._haloTmp.v;
      const base = h.i * D.count;
      const nBig = G.fragments[0] + Math.floor(Math.random() * (G.fragments[1] - G.fragments[0] + 1));
      const nAll = nBig + G.sparks[0] + Math.floor(Math.random() * (G.sparks[1] - G.sparks[0] + 1));
      for (let j = 0; j < D.count; j++) {
        const idx = base + j;
        const big = j < nBig;
        if (j >= nAll) {
          la.setXYZW(idx, 0, 0, 1, 1);
          continue;
        }
        d.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
        if (d.lengthSq() < 1e-4) d.set(0, 1, 0);
        d.normalize();
        const cone = big || Math.random() < 0.65;
        const spread = (0.9 + 1.3 * vac) * (big ? 0.35 : 0.25 + 0.75 * Math.random() ** 1.5); // км/с вокруг общей скорости
        d.multiplyScalar(cone ? spread * 0.8 : spread * 1.4);
        if (cone) d.addScaledVector(cm, along * (big ? 0.6 + 0.5 * Math.random() : 0.25 + 0.85 * Math.random()));
        d.multiplyScalar(U);
        pa.setXYZ(idx, pos.x, pos.y, pos.z);
        va.setXYZW(idx, d.x, d.y, d.z, this.exoClock);
        const life = big ? 2 + 1.5 * Math.random() : 1 + Math.random();
        la.setXYZW(idx, life, (4 + Math.round(2 * vac)) + (big ? 1 : 0) + Math.random() * 0.999, big ? 1.1 + 0.7 * Math.random() : 0.55 + 0.55 * Math.random(), big ? 1 : 0.45 + 0.45 * Math.random());
      }
      pa.needsUpdate = va.needsUpdate = la.needsUpdate = true;
      this.exoDebrisDeath = Math.max(this.exoDebrisDeath || 0, this.exoClock + 7);
      this.exoDebris.visible = true;
    }

    _updateExoHalos(simDt) {
      if (!this.exoPool) return;
      if (simDt > 0) this.exoClock += simDt;
      for (let i = this.activeExo.length - 1; i >= 0; i--) {
        const h = this.activeExo[i];
        if (simDt > 0) h.age += simDt;
        if (h.age >= Math.max(h.p.shellLife, h.p.veilLife)) {
          this.activeExo.splice(i, 1);
          h.group.visible = false;
          this.exoPool.push(h);
        }
      }
      if (this.exoDebris.visible && this.exoClock > (this.exoDebrisDeath || 0)) this.exoDebris.visible = this.exoTrails.visible = false;
    }

    _resetExoHalos() {
      if (!this.exoPool) return;
      for (const h of this.activeExo) {
        h.group.visible = false;
        this.exoPool.push(h);
      }
      this.activeExo = [];
      const la = this.exoDebris.geometry.getAttribute('aLife');
      la.array.fill(0);
      la.needsUpdate = true;
      this.exoDebris.visible = false;
      this.exoTrails.geometry.getAttribute('aVel').array.fill(0);
      this.exoTrails.geometry.getAttribute('aVel').needsUpdate = true;
      this.exoTrails.visible = false;
      this.exoClock = 0;
      this.exoDebrisDeath = 0;
    }

    // После установки камеры: размеры (только физические, без раздувания), прозрачность и вспышка
    _drawExoHalos() {
      if (!this.exoPool) return;
      const cfg = EXO_INTERCEPT_HALO_CONFIG;
      const U = window.KM_TO_UNITS;
      const cam = this.camera;
      this.exoDebrisU.uClock.value = this.exoClock;
      this.exoDebrisU.uPx.value = this.renderer.domElement.height / (2 * Math.tan((cam.fov * Math.PI) / 360));
      this.exoDebrisU.uBrightness.value = cfg.brightnessScale;
      const layer = (mesh, u, L, maxKm, life, age, stretch, P, initKm, pow) => {
        const tn = Math.min(1, age / Math.max(life, 1e-3));
        const e = 1 - Math.pow(1 - tn, pow); // быстрый старт, плавный выход на потолок
        const r = Math.max(1e-6, (initKm + (maxKm - initKm) * e) * U);
        mesh.scale.set(r, r * stretch, r);
        const fadeIn = Math.min(1, age / 0.12);
        const fadeOut = 1 - (tn < 0.6 ? 0 : ((tn - 0.6) / 0.4) ** 2 * (3 - 2 * ((tn - 0.6) / 0.4)));
        u.uOpacity.value = (L.peakOpacity * P.strength * fadeIn * fadeOut) / (1 + L.thinning * tn * tn);
        u.uT.value = tn;
        u.uBrightness.value = cfg.brightnessScale;
        mesh.visible = tn < 1;
      };
      const gameLayer = (mesh, u, maxKm, P, age) => {
        const tn = Math.min(1, age / P.shellLife);
        const r = Math.max(1e-6, maxKm * this._gameHaloFront(P, age) * U);
        mesh.scale.set(r, r * (1 + (P.stretch - 1) * 0.8), r);
        const q = Math.max(0, (tn - 0.15) / 0.85);
        u.uOpacity.value = Math.min(1, P.strength * Math.min(1, age / 0.05));
        u.uFade.value = 1 - q * q * (3 - 2 * q);
        u.uT.value = tn;
        mesh.visible = tn < 1;
      };
      for (const h of this.activeExo) {
        const P = h.p;
        if (P.game) {
          gameLayer(h.ring, h.ringU, P.shellMax, P, h.age);
          h.shell.scale.copy(h.ring.scale);
          h.shell.visible = h.veil.visible = false;
        } else {
        layer(h.shell, h.shellU, cfg.shell, P.shellMax, P.shellLife, h.age, 1 + (P.stretch - 1) * 0.85, P, P.shellInit, P.shellPow);
        layer(h.veil, h.veilU, cfg.veil, P.veilMax, P.veilLife, h.age, P.stretch, P, P.veilInit, P.veilPow);
        }
        if (P.drift) h.group.position.copy(h.origin).addScaledVector(h.dir, P.drift * U * (1 - Math.exp(-h.age / P.driftTau)));
        const C = cfg.coreFlash;
        const game = this._simFxOn();
        const peak = game ? 0.015 : C.peakSec, fade = game ? 0.095 : P.coreFade; // обычная игра: вся вспышка ~0,1 с
        const km = this.camera.position.distanceTo(h.group.position) / U;
        const k = Math.min(1, Math.max(0, (km - 40) / 260));
        const att = game ? 1 - k * k * (3 - 2 * k) : 1; // с высоты и из космоса вспышка меньше и гаснет
        const rise = Math.min(1, h.age / peak);
        const fall = h.age <= peak ? 1 : Math.exp(-((h.age - peak) / (fade / 3)));
        if (P.vac) {
          const V = cfg.vacuum;
          h.coreU.uCoreSize.value = Math.min(V.coreMaxKm, V.coreMinKm + V.coreShellFrac * (h.shell.scale.x / U)) * U;
        } else h.coreU.uCoreSize.value = P.coreR * U * (0.5 + 0.5 * rise); // мировой масштаб
        h.coreU.uCoreSize.value *= game ? 0.25 + 0.75 * att : 1;
        h.coreU.uOpacity.value = att * (P.vac ? Math.max(0.85, rise) : rise) * fall * Math.min(1, P.strength * 1.3) * cfg.brightnessScale;
        h.core.visible = h.age < peak + fade && att > 0.01;
      }
    }

    // Обычная игра: доля конечного радиуса ореола (0…1) по возрасту — быстрый толчок, затем медленный рост; не убывает
    _gameHaloFront(P, age) {
      const G = EXO_INTERCEPT_HALO_CONFIG.game;
      const x = 1 - Math.pow(Math.min(1, age / G.popSec), G.popPow);
      const tn = Math.min(1, age / P.shellLife);
      return G.popShare * (1 - x * x) + ((1 - G.popShare) * Math.log(1 + G.creep * tn)) / Math.log(1 + G.creep);
    }

    // Старт авто-отъезда камеры от события h (гало Типа C или атмосферный перехват выше 28 км)
    _startExoDolly(h, pos) {
      // Замедленный перехват (кинокадр уже держит точку удара) — камера плавно отъезжает вместе с ростом гало
      if (this.cinematicIntercept && this.slowMoHoldTimer > 0 && !this.trailerRunning) {
        const dl = this._dolly || (this._dolly = { h: null, peak: 0, center: new THREE.Vector3(), userAim: false });
        dl.h = h;
        dl.peak = EXO_DOLLY_CONFIG.minDistKm * window.KM_TO_UNITS;
        // «Power»: в момент удара камера стоит на смотровой точке; отъезд только вместе с ростом гало
        dl.withHalo = !!this.powerRunning;
        dl.d0 = this.camState.distance;
        if (dl.withHalo) dl.peak = dl.d0;
        dl.vel = 0;
        dl.endMul = 1;
        dl.peakPrev = 0;
        dl.userAim = false;
        dl.ending = false;
        dl.on = true;
        // Темп сцены подбирается так, чтобы гало от удара до затухания заняло ~sceneRealSec по часам
        const D0 = EXO_DOLLY_CONFIG;
        dl.rampT = 0;
        dl.scaleStart = Math.max(0.004, Math.min(0.32, this.currentEffectiveScale || 0.32)); // от темпа удара, без скачка
        dl.scale = dl.scaleStart;
        dl.scale0 = Math.max(D0.minTimeScale, Math.min(D0.maxTimeScale, (h.p.shellLife * D0.growthFrac) / Math.max(1, D0.sceneRealSec - D0.exitSec)));
        dl.center.copy(pos);
        // Ракурс перехвата после удара не меняется (ни вниз к Земле, ни вбок): только отъезд назад
      }
    }

    // Те же размеры кадра по высоте, что у гало Типа C: камера у «Хец-2» ведёт себя как прежде
    _fillExoDollyParams(P, altKm, impulse) {
      const cfg = EXO_INTERCEPT_HALO_CONFIG;
      const sm = (a, b, x) => {
        const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
        return k * k * (3 - 2 * k);
      };
      P.shellMax = this._exoAt(cfg.shellMaxKm, altKm);
      P.shellLife = this._exoAt(cfg.shellLifeSec, altKm);
      P.veilMax = this._exoAt(cfg.veilMaxKm, altKm);
      P.veilLife = this._exoAt(cfg.veilLifeSec, altKm);
      P.coreR = cfg.coreFlash.radiusKm + (cfg.coreFlash.radiusHighKm - cfg.coreFlash.radiusKm) * sm(60, 110, altKm);
      P.stretch = impulse ? 1 + (cfg.veil.stretchMax - 1) * (0.5 + 0.5 * sm(40, 100, altKm)) : 1;
      P.debrisVmax = cfg.debris.speedKmS[1] + (cfg.debris.speedHighKmS[1] - cfg.debris.speedKmS[1]) * sm(60, 100, altKm);
    }

    // ── Атмосферный перехват (ATMOSPHERIC_INTERCEPT_VFX_CONFIG) ──
    // Всё создаётся здесь один раз. Событие = группа: клуб (луч сквозь объём), «усы», точки, рябь, вспышка.
    // Движение считает видеокарта по возрасту события uAge, процессор меняет только uniform-ы
    _buildAtmoInterceptPool() {
      const cfg = ATMOSPHERIC_INTERCEPT_VFX_CONFIG;
      const vol = this.renderer.capabilities.isWebGL2;
      const noiseVol = { value: vol ? this._makeBillowVolume() : null };
      const shared = (this.atmoU = {
        uNoise: { value: this._gasNoise },
        uHazeSunDir: this.atmosphereUniforms.uSunDir, // живая ссылка на Солнце
        uHazeOn: HAZE_UNIFORMS.uHazeOn,
        uPx: { value: 1000 },
        uFade: { value: 0 }, // 1 — обычная игра: искры и осколки меньше пикселя растворяются (фильмы Power не меняются)
        uDark: { value: 0 } // 1 — тёмное небо вокруг: ночь или большая высота
      });
      const air = `
        ${HAZE_COLOR_GLSL}
        uniform float uHazeOn, uAltKm;
        // Доля воздуха между камерой и событием — как у дыма следов
        float airHaze(vec3 to) {
          float dist = max(length(to), 1e-6), d = dist * 4.0;
          float h0 = max(uAltKm, 0.0), h1 = max(cameraPosition.y, 0.0) * 4.0, dh = h1 - h0;
          float mie = abs(dh) < 0.05 ? exp(-h0 / 2.5) : 2.5 * (exp(-h0 / 2.5) - exp(-h1 / 2.5)) / dh;
          float ray = abs(dh) < 0.05 ? exp(-h0 / 8.0) : 8.0 * (exp(-h0 / 8.0) - exp(-h1 / 8.0)) / dh;
          float el = max(to.y, 0.0) / dist;
          return (1.0 - exp(-d * (mie * 0.0147 + ray * 0.0041) * (1.0 - 0.65 * hazeOrbit(h1))) * (1.0 - hazeLimit(d * 0.7, h1, el))) * hazeNear(d) * uHazeOn;
        }`;
      // Свет: днём тёплое Солнце и прохладное небо, в сумерках Солнце рыжее, ночью остаётся слабый холодный фон
      const light = `
        uniform vec3 uHazeSunDir;
        float dayK() { return smoothstep(-0.12, 0.18, uHazeSunDir.y); }
        vec3 sunCol() { return mix(vec3(1.0, 0.66, 0.42), vec3(1.0, 0.955, 0.87), smoothstep(0.0, 0.35, uHazeSunDir.y)) * dayK(); }
        vec3 skyCol() { return mix(vec3(0.17, 0.18, 0.205), vec3(0.43, 0.50, 0.61), dayK()); }`;
      const LOG_V = '#include <common>\n#include <logdepthbuf_pars_vertex>\n';
      const LOG_F = '#include <common>\n#include <logdepthbuf_pars_fragment>\n';

      // 1. Клуб: 5–10 перекрывающихся шаров + копоть, края рвёт бугристый объёмный шум, свет — луч к Солнцу сквозь дым
      const cloudVert = `${LOG_V}${air}
        uniform vec3 uCamRel;
        varying vec3 vP; varying float vHaze;
        void main() {
          vP = position;
          vHaze = airHaze(uCamRel);
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <logdepthbuf_vertex>
        }`;
      const cloudFrag = `
        ${vol ? 'precision highp sampler3D;\nuniform sampler3D uVol;' : 'uniform sampler2D uNoise;'}
        ${LOG_F}${HAZE_COLOR_GLSL}${light}
        uniform vec3 uCam, uCamRel;
        uniform vec4 uBlob[10];
        uniform vec4 uSootB[4];
        uniform float uSigma, uErode, uEvo, uSeed, uGlow, uSoot, uFade, uSteps, uSoft, uWarm, uJag, uPuff, uCoreSm, uDet;
        varying vec3 vP; varying float vHaze;
        float nz(vec3 p) {
          ${vol ? 'return texture(uVol, p).r;' : 'return (texture2D(uNoise, p.xy).r + texture2D(uNoise, p.yz + 0.31).r + texture2D(uNoise, p.zx + 0.67).r) / 3.0;'}
        }
        // > 0 внутри объединения шаров (гладкий минимум расстояний)
        float shape(vec3 p) {
          vec3 pw = p;
          if (uPuff > 0.5) { // обычная игра: шары сминаются в один асимметричный рваный ком со своим поворотом
            float c = cos(uSeed * 2.3), k = sin(uSeed * 2.3);
            pw.xz = mat2(c, k, -k, c) * pw.xz;
            pw *= vec3(0.90, 1.14, 1.04);
            vec3 q = pw * 0.55 + uSeed * 0.37;
            pw += (vec3(nz(q), nz(q + 0.31), nz(q + 0.67)) - 0.5) * 0.55;
          }
          float d = 10.0;
          for (int i = 0; i < 10; i++) {
            if (uBlob[i].w <= 0.0) break;
            float s = length(pw - uBlob[i].xyz) - uBlob[i].w;
            float h = max(0.09 - abs(d - s), 0.0) / 0.09;
            d = min(d, s) - h * h * 0.0225;
          }
          if (uPuff > 0.5) d = min(d, length(pw * vec3(1.0, 1.1, 0.95)) - 0.46); // общее плотное ядро: не «три шарика»
          return -d;
        }
        float cut(float s, float n, vec3 p) {
          return smoothstep(0.0, mix(0.07, 0.05, uPuff) + uErode * 0.5 + uSoft, s + (n - 0.6) * (0.6 + uErode * 0.4) - uErode * 0.12) * (1.0 - smoothstep(0.84, 0.98, length(p)));
        }
        float bump(vec3 p) {
          vec3 q = p * 0.8 + vec3(uSeed, uSeed * 1.7, uSeed * 0.6) + vec3(0.0, -uEvo, uEvo * 0.4);
          float n = nz(q) * 0.6 + nz(q * 2.9 + 0.37) * 0.4;
          // мелкие «кочаны» по краю
          if (uPuff > 0.5) n += ((abs(nz(q * 5.3 + 0.11) * 2.0 - 1.0) - 0.3) * 0.17 * smoothstep(0.0, 0.5, uDet) + (abs(nz(q * 11.0 + 0.53) * 2.0 - 1.0) - 0.3) * 0.04 * smoothstep(0.5, 1.0, uDet));
          return n;
        }
        void main() {
          #include <logdepthbuf_fragment>
          vec3 rd = normalize(vP - uCam);
          float b = dot(uCam, rd), q = b * b - dot(uCam, uCam) + 1.0;
          if (q <= 0.0) discard;
          q = sqrt(q);
          float t0 = max(-b - q, 0.0), t1 = -b + q;
          if (t1 <= t0) discard;
          float dt = 2.0 / uSteps;
          float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          float t = t0 + dt * mix(jit, 0.5 + (jit - 0.5) * 0.35, uPuff); // у клуба обычной игры случайный сдвиг меньше: не видно сетки точек
          vec3 L = normalize(uHazeSunDir), sc = sunCol(), ac = skyCol(), C = vec3(0.0);
          float T = 1.0, ts = -1.0;
          for (int i = 0; i < 72; i++) {
            if (t > t1 || T < 0.02) break;
            vec3 p = uCam + rd * t;
            float s = shape(p);
            if (s < -0.22) { t += max(dt, -s - 0.18); continue; }
            float n = bump(p);
            float d = cut(s, n, p) * smoothstep(0.0, 0.3, t); // у самой камеры дым не встаёт стеной
            if (d > 0.01) {
              vec3 p1 = p + L * 0.08, p2 = p + L * 0.24, p3 = p + L * 0.5;
              float n1 = bump(p1); // тот же отсчёт к Солнцу даёт и рельеф: буфет светлее, впадина темнее
              float od = cut(shape(p1), n1, p1) * 0.13 + smoothstep(-0.02, 0.12, shape(p2)) * 0.2 + smoothstep(-0.02, 0.12, shape(p3)) * 0.3;
              float lit = 0.72 * exp(-od * uSigma * 0.5) + 0.28 * exp(-od * uSigma * 0.1);
              float sk = 0.0;
              for (int j = 0; j < 4; j++) if (uSootB[j].w > 0.0) sk = max(sk, 1.0 - smoothstep(0.35, 1.25, length(p - uSootB[j].xyz) / uSootB[j].w + (n - 0.55) * 0.9));
              vec3 alb = mix(vec3(1.0, 0.972, 0.925), vec3(0.17, 0.155, 0.145), sk * uSoot);
              float cav = 0.6 + 0.4 * smoothstep(0.38, 0.78, n); // впадины между буграми темнее
              // серовато-дымное ядро внутри, светлый край; сторона к Солнцу заметно светлее теневой
              alb = mix(alb, vec3(0.74, 0.755, 0.79), (1.0 - smoothstep(0.04, 0.5, dot(p, p))) * 0.55 * uJag);
              vec3 col = alb * (ac * mix(cav, 1.0, 0.45 * uJag) * (0.92 + 0.16 * p.y) + sc * lit * (0.6 + 0.22 * uJag));
              col = min(col, vec3(0.965, 0.95, 0.925)); // без глухого белого
              if (uPuff > 0.5) { // светло-серый дым боевой части: освещённый бок дымчато-белый, низ и складки серые; ночью как было
                  float emb = clamp((n - n1) * 1.9 + 0.5, 0.0, 1.0); // сторона клуба, обращённая к Солнцу
                  float lobe = smoothstep(0.34, 0.68, nz(p * 0.95 + vec3(uSeed * 0.53, -uEvo, uSeed * 0.29))); // крупные клубы и провалы между ними
                  float sun1 = clamp(smoothstep(0.05, 0.62, lit * cav + 0.22 * p.y + 0.08) + (emb - 0.5) * 0.45 + (lobe - 0.5) * 0.6 - 0.12, 0.0, 1.0);
                  // тень не плоская: от глубокой сизой в складках до светлой с голубым отсветом неба на выпуклостях
                  vec3 shade = mix(vec3(0.31, 0.36, 0.47), vec3(0.66, 0.71, 0.81), clamp(lobe * 0.75 + emb * 0.6 - 0.2, 0.0, 1.0));
                  vec3 dayCol = mix(shade, mix(vec3(0.86, 0.72, 0.62), vec3(0.925, 0.905, 0.875), smoothstep(0.0, 0.35, L.y)), sun1);
                dayCol *= 1.0 - 0.24 * uCoreSm * (1.0 - smoothstep(0.2, 0.8, length(p))); // свежее ядро темнее, дымнее
                col = mix(col, dayCol, dayK() * (1.0 - sk * uSoot));
              }
              // Отсвет вспышки изнутри: у центра светло-жёлтый, дальше янтарный
              float r2 = dot(p, p);
              if (uJag > 0.5) { // Перехват «Купола»: тот же свет изнутри, но неровными языками, а не шаром
                float s = clamp(0.85 + 0.4 * sin(p.x * 6.0 + uSeed) * sin(p.y * 5.0 - uSeed * 2.0) + 0.25 * sin((p.z + p.x - p.y) * 7.0 + uSeed * 3.0) + 1.6 * (n - 0.58), 0.35, 1.45);
                r2 /= s * s * 0.62; // свет ближе к сердцевине, края клуба остаются белыми
              }
              col += (vec3(1.0, 0.52, 0.2) * exp(-r2 * 4.5) + vec3(0.5, 0.42, 0.26) * exp(-r2 * 22.0) * (1.0 - uJag)) * uGlow * (0.55 + 0.45 * n);
              // Днём свет изнутри: дым у центра золотисто-оранжевый и плавно переходит в обычный белый
              col = mix(col, vec3(1.0, 0.72, 0.34), uWarm * exp(-r2 * 3.2));
              // Мягкая кромка: у самой поверхности дым реже (пушистый спад), ядро той же плотности
              float skin = mix(1.0, mix(0.07, 1.0, smoothstep(0.0, 0.2, s + (n - 0.62) * 0.55)), uPuff);
              float a = 1.0 - exp(-d * skin * uSigma * dt);
              C += col * a * T;
              T *= 1.0 - a;
              if (ts < 0.0 || T > 0.85) ts = t;
            }
            t += dt;
          }
          float A = 1.0 - T;
          if (A * uFade < 0.004) discard;
          // Глубина — у видимой поверхности дыма, а не у стенки сферы: модели внутри клуба и за ним закрыты, перед ним видны
          #if defined(USE_LOGDEPTHBUF) && defined(USE_LOGDEPTHBUF_EXT)
            float wd = (vFragDepth - 1.0) * ts / max(length(vP - uCam), 1e-6);
            gl_FragDepthEXT = log2(1.0 + max(wd, 0.0)) * logDepthBufFC * 0.5;
          #endif
          vec3 c = C / max(A, 1e-4);
          if (uPuff > 0.5) { // тонкие края просвечивают: тёплый дымчатый свет, сильнее в сторону Солнца (silver lining)
            float fwd = pow(max(dot(rd, L), 0.0), 3.0);
            c = mix(c, vec3(0.95, 0.93, 0.90), (1.0 - smoothstep(0.25, 0.95, A)) * (0.2 + 0.6 * fwd) * dayK());
          }
          c = mix(c, hazeAirColor(-uCamRel, L), vHaze * dayK());
          gl_FragColor = vec4(c, A * uFade * (1.0 - vHaze * (1.0 - dayK())));
        }`;

      // Полёт осколка: вылет мгновенный, воздух почти сразу гасит скорость (beta, 1/с — по плотности на высоте), дальше падение
      const traj = `
        uniform float uAge, uG;
        vec3 traj(vec4 A, float T, float beta, float kf, float g, float t) {
          float x = A.w * (0.8 * (1.0 - exp(-beta * t)) + 0.2 * log(1.0 + beta * t) / log(1.0 + beta * T));
          return A.xyz * x - vec3(0.0, uG * g * (t - (1.0 - exp(-kf * t)) / kf) / kf, 0.0);
        }`;
      // 2. «Усы»: лента вдоль пройденного пути, дым остаётся в точке выброса, ширится, извивается и тает
      const streakVert = `#define SAG ${cfg.streak.sag.toFixed(3)}
#define BEND ${cfg.streak.bend.toFixed(3)}
${LOG_V}${air}${traj}
        attribute vec4 iA; // направление, дальность
        attribute vec4 iB; // время полёта, β, полуширина, случайное
        attribute vec4 iC; // вид (0 — осколок, 1 — стык со шлейфом), жизнь дыма, плотность
        uniform vec3 uCamRel;
        uniform float uPx, uCloudR, uSag, uWob, uCone, uBend, uGrav, uRagS;
        varying vec2 vQ; varying float vA, vHaze, vNear, vSeed; varying vec3 vSide, vView;
        void main() {
          float s = position.x, T = iB.x, sd = iB.w * 6.2832;
          vec3 c, tg; float sa, w, a;
          if (iC.x < 0.5) {
            float tm = min(uAge, T), t = tm * s * s * s;
            c = traj(iA, T, iB.y, 0.22, uGrav, t);
            float e = max(t * 0.05, 0.0005);
            tg = traj(iA, T, iB.y, 0.22, uGrav, t + e) - c;
            sa = uAge - t;
            w = iB.z * (0.22 + 1.25 * (1.0 - exp(-sa / 0.8)) + 0.7 * sa / iC.y) * mix(1.0, 0.6, t / T);
            a = (1.0 - 0.6 * t / T) * (1.0 - smoothstep(mix(0.92, 0.7, smoothstep(T, T * 1.6, uAge)), 1.0, s)) * (1.0 - smoothstep(0.15, 1.0, sa / iC.y));
            a *= smoothstep(0.3, 0.85, length(c) / max(uCloudR, 1e-6));
          } else {
            c = iA.xyz * iA.w * s; tg = iA.xyz; sa = uAge + s;
            w = iB.z * (0.45 + 0.75 * s) * (1.0 + 0.8 * uAge / iC.y);
            a = (1.0 - smoothstep(0.35, 1.0, s)) * (1.0 - smoothstep(0.25, 1.0, uAge / iC.y)) * smoothstep(0.0, 0.04, uAge);
            // В миг взрыва хвост виден до самого центра, затем его начало тонет в дыму
            a *= mix(1.0, smoothstep(0.35, 0.9, length(c) / max(uCloudR, 1e-6)), smoothstep(0.15, 0.7, uAge));
          }
          // Завитки: старый дым расползается в стороны от прямой
          float wv = length(c) / max(iB.z, 1e-7) * uWob;
          vec3 wob = vec3(sin(wv * 0.31 + sd), sin(wv * 0.23 + sd * 1.7), cos(wv * 0.27 + sd * 0.6)) + 0.5 * vec3(cos(wv * 0.83 + sd), sin(wv * 0.71 + sd * 2.1), sin(wv * 0.77 + sd));
          c += wob * iB.z * 1.3 * (1.0 - exp(-sa / 1.1)) * smoothstep(0.0, 0.15, s);
          if (iC.x < 0.5) { w *= mix(1.0, 0.4 + 1.3 * s, uCone); a *= mix(1.0, 1.0 - 0.65 * s, uCone);
            w *= 1.0 + uRagS * (0.55 * sin(wv * 0.47 + sd * 3.0) * sin(wv * 0.19 + sd)); }
          // Провисание: чем дальше от центра, тем сильнее след оседает вниз дугой
          float reach = length(c) / max(iA.w, 1e-7);
          if (iC.x < 0.5) { float sg = 2.0 * uSag * reach * (1.0 - exp(-uAge / 1.2)); c.y -= 0.5 * sg * reach * iA.w; tg = normalize(tg) - vec3(0.0, sg, 0.0);
            vec3 bd = cross(iA.xyz, vec3(sin(sd), cos(sd * 1.7), sin(sd * 2.3))) * uBend * (1.0 - exp(-uAge / 0.8));
            c += bd * reach * reach * iA.w; tg += bd * 2.0 * reach; }
          vec3 to = uCamRel - c;
          float dist = max(length(to), 1e-6);
          vec3 side = cross(normalize(tg), to / dist);
          side /= max(length(side), 1e-3);
          float px = uPx / dist, ww = max(w, ${cfg.streak.minPx.toFixed(2)} * 0.5 / px);
          vA = a * iC.z * pow(w / ww, 0.8);
          vQ = vec2(wv, position.y);
          vSeed = iB.w; vSide = side * position.y; vView = to / dist;
          vNear = exp(-length(c) / max(uCloudR * 0.8, 1e-6));
          vHaze = airHaze(uCamRel);
          vec4 mvPosition = modelViewMatrix * vec4(c + side * position.y * ww, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <logdepthbuf_vertex>
          if (iC.y <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        }`;
      const streakFrag = `${LOG_F}${HAZE_COLOR_GLSL}${light}
        uniform sampler2D uNoise; uniform vec3 uCamRel; uniform float uGlow, uRagS;
        varying vec2 vQ; varying float vA, vHaze, vNear, vSeed; varying vec3 vSide, vView;
        void main() {
          #include <logdepthbuf_fragment>
          float v = vQ.y;
          vec2 q = vec2(vQ.x * 0.045 + vSeed * 9.0, v * 0.16 + vSeed * 5.0);
          float n = texture2D(uNoise, q).r * 0.6 + texture2D(uNoise, q * 2.9 + 0.4).r * 0.4;
          float a = vA * smoothstep(0.0, 0.7, 1.0 - abs(v) - 0.75 * (1.0 - n)) * (0.5 + 0.95 * n);
          // рваная дымка: сгустки и разрывы по длине, с разным краем
          float g = texture2D(uNoise, vec2(vQ.x * 0.021 + vSeed * 7.0, vSeed * 3.0 + v * 0.05)).r * 0.65 + texture2D(uNoise, vec2(vQ.x * 0.067 + vSeed * 2.0, v * 0.3)).r * 0.35;
          a *= mix(1.0, smoothstep(0.30, 0.66, g) * 1.5, uRagS);
          if (a < 0.006) discard;
          vec3 nr = normalize(vSide + vView * sqrt(max(0.0, 1.0 - v * v)) * 0.8 + (n - 0.5) * vec3(0.8, 1.4, 0.6));
          float lit = smoothstep(-0.6, 0.8, dot(nr, normalize(uHazeSunDir)));
          vec3 c = min(skyCol() * 1.12 + sunCol() * (0.14 + 0.36 * lit), vec3(0.96, 0.95, 0.93));
          c += vec3(1.0, 0.56, 0.22) * uGlow * vNear * 0.5;
          c = mix(c, hazeAirColor(-uCamRel, uHazeSunDir), vHaze * dayK());
          gl_FragColor = vec4(c, min(a, 0.92) * (1.0 - vHaze * (1.0 - dayK())));
        }`;

      // 3. Точки: 0 — раскалённый конец «уса», 1 — тёмный обломок, 2 — тёплая искра топлива
      const ptVert = `${LOG_V}${air}${traj}
        attribute vec4 aA; attribute vec4 aB; attribute vec4 aC; // как у лент; aB.z — размер, aC: вид, жизнь, яркость
        uniform vec3 uCamRel; uniform float uPx, uHotPx, uGrav, uFade;
        varying vec4 vC; varying float vHot, vRot;
        void main() {
          float k = aC.x, t = uAge / max(aC.y, 1e-3);
          if (aC.y <= 0.0 || t >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
          bool cold = k > 0.5 && k < 1.5;
          vec3 c = traj(aA, aB.x, aB.y, cold ? 0.12 : 0.22, cold ? ${(cfg.debris.gravityMul / cfg.streak.gravityMul).toFixed(3)} : (k < 0.5 ? uGrav : 1.0), k < 0.5 ? min(uAge, aB.x) : uAge);
          float px = aB.z * uPx / max(length(uCamRel - c), 1e-6);
          float m = cold ? ${cfg.debris.minPx.toFixed(2)} : 1.6;
          float far = mix(1.0, smoothstep(0.15, 1.2, px), uFade);
          if (far <= 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
          gl_PointSize = clamp(px, mix(1.0, m, far), min(uHotPx, 40.0));
          float a = aC.z * min(1.0, pow(px / m, 0.7)) * far;
          vHot = cold ? 0.0 : 1.0;
          vRot = aB.w * 6.2832 + uAge * (aB.w - 0.5) * 14.0; // обломок кувыркается
          vec3 hot = mix(mix(vec3(1.0, 0.9, 0.62), vec3(1.0, 0.55, 0.16), smoothstep(0.05, 0.4, t)), vec3(0.55, 0.16, 0.04), smoothstep(0.5, 1.0, t));
          vC = cold ? vec4(vec3(0.075, 0.07, 0.068), a * (1.0 - smoothstep(0.6, 1.0, t)) * smoothstep(0.03, 0.12, uAge)) : vec4(hot, a * pow(1.0 - t, 1.3));
          vC.a *= 1.0 - airHaze(uCamRel);
          vec4 mvPosition = modelViewMatrix * vec4(c, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <logdepthbuf_vertex>
        }`;
      const ptFrag = `${LOG_F}
        varying vec4 vC; varying float vHot, vRot;
        void main() {
          #include <logdepthbuf_fragment>
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float a;
          if (vHot > 0.5) a = exp(-dot(p, p) * 3.5) * (1.0 - smoothstep(0.7, 1.0, length(p)));
          else {
            p = mat2(cos(vRot), sin(vRot), -sin(vRot), cos(vRot)) * p;
            a = 1.0 - smoothstep(0.55, 0.95, max(abs(p.x) * 1.1 + abs(p.y) * 0.5, abs(p.y) * 1.7)); // угловатый кусок
          }
          a *= vC.a;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vC.rgb * a, a * (1.0 - vHot)); // искры складываются со светом, обломки закрывают фон
        }`;

      // 4. Вспышка и 5. рябь сжатия: квады лицом к камере, альфа в нуле до края
      const quadVert = `${LOG_V}
        uniform float uSize; varying vec2 vQ;
        void main() {
          vQ = position.xy;
          vec4 mvPosition = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          mvPosition.xy += position.xy * uSize;
          gl_Position = projectionMatrix * mvPosition;
          #include <logdepthbuf_vertex>
        }`;
      const flashFrag = `${LOG_F}
        uniform float uK, uHalo, uWarm, uFk, uJag, uRay, uSoftPop; varying vec2 vQ;
        void main() {
          #include <logdepthbuf_fragment>
          float r2 = dot(vQ, vQ);
          if (uSoftPop > 0.5) { // обычная игра: мягкое тёплое свечение размером с клуб, без острых краёв и белого пятна
            float g = atan(vQ.y, vQ.x);
            float s = 0.90 + 0.08 * sin(g * 2.0 + uRay) + 0.06 * sin(g * 3.0 - uRay * 2.3);
            float q2 = r2 / (s * s);
            float core = exp(-q2 * 11.0);
            float al = clamp((exp(-q2 * 4.2) * 0.62 + core * 0.3) * uK, 0.0, 0.85) * (1.0 - smoothstep(0.6, 1.0, r2));
            if (al < 0.004) discard;
            vec3 col = mix(mix(vec3(1.0, 0.95, 0.86), vec3(1.0, 0.70, 0.42), uHalo), vec3(1.0, 0.97, 0.91), core);
            gl_FragColor = vec4(col * al * 1.08, al);
            return;
          }
          if (uJag > 0.5) { // Перехват «Купола»: та же вспышка, но не круг — контур вытянутый и неровный
            float g = atan(vQ.y, vQ.x);
            float s = 0.72 + 0.14 * sin(g * 2.0 + uRay) + 0.09 * sin(g * 3.0 - uRay * 2.3) + 0.05 * sin(g * 5.0 + uRay * 1.7);
            r2 /= s * s;
          }
          float e = 1.0 - smoothstep(0.55, 1.0, r2);
          vec3 c = vec3(1.0, 0.985, 0.93) * exp(-r2 * 38.0) * 1.5 + vec3(1.0, 0.74, 0.36) * exp(-r2 * 7.0) * uHalo;
          c *= uK * e;
          float al = 0.0;
          if (uWarm > 0.0) {
            // Днём: ядро #FFFDF5 → #FFE49E складывается со светом неба, ореол #FFAE42 ещё и заслоняет синеву (иначе он белый) и сжимается
            float core = uJag > 0.5 ? exp(-r2 * 9.0) * uK * 0.8 : exp(-r2 * 26.0) * uK * 1.7; // у «Купола» сердцевина размыта
            float halo = exp(-r2 * mix(16.0, 5.5, uFk)) * uFk * e * 0.75;
            c = mix(vec3(1.0, 0.894, 0.62), vec3(1.0, 0.992, 0.96), clamp(core, 0.0, 1.0)) * core * e + vec3(1.0, 0.682, 0.259) * halo;
            al = halo;
          }
          if (uJag > 0.5) c = min(c, vec3(1.0, 0.86, 0.6) * min(uK, 1.0)); // без белого «кругляшка» в середине
          if (max(c.r, c.b) < 0.004) discard;
          gl_FragColor = vec4(c, al);
        }`;
      const shockFrag = `${LOG_F}${light}
        uniform float uK, uW; varying vec2 vQ;
        void main() {
          #include <logdepthbuf_fragment>
          float r = length(vQ);
          float a = uK * (exp(-pow((r - 0.9 + uW * 0.5) / uW, 2.0)) * (1.0 - smoothstep(0.9, 1.0, r)) + 0.12 * smoothstep(0.4, 0.9, r) * step(r, 0.9) * step(uW, 0.05));
          if (a < 0.003) discard;
          gl_FragColor = vec4(min(skyCol() * 1.2 + sunCol() * 0.4, vec3(0.96)), a);
        }`;

      const SEG = 48;
      const rib = [];
      const idx = [];
      for (let i = 0; i <= SEG; i++) {
        rib.push(i / SEG, -1, 0, i / SEG, 1, 0);
        if (i < SEG) idx.push(i * 2, i * 2 + 1, i * 2 + 3, i * 2, i * 2 + 3, i * 2 + 2);
      }
      const ribPos = new THREE.Float32BufferAttribute(rib, 3);
      const ball = new THREE.SphereGeometry(1.03, 24, 16);
      const quad = new THREE.PlaneGeometry(2, 2);
      const base = { transparent: true, depthTest: true, depthWrite: false };
      const attr = (Cls, n) => {
        const a = new Cls(new Float32Array(n * 4), 4);
        a.setUsage(THREE.DynamicDrawUsage);
        return a;
      };
      this.atmoGroup = new THREE.Group();
      this.scene.add(this.atmoGroup);
      this.atmoPool = [];
      this.atmoActive = [];
      this._atmoTmp = { d: new THREE.Vector3(), imp: new THREE.Vector3(), v: new THREE.Vector3() };
      const nPool = this.touchUi ? cfg.poolSizeMobile : cfg.poolSize;
      for (let i = 0; i < nPool; i++) {
        const u = {
          ...shared,
          uAge: { value: 0 },
          uAltKm: { value: 0 },
          uCamRel: { value: new THREE.Vector3() },
          uCloudR: { value: 0.01 },
          uG: { value: 0.00981 * cfg.streak.gravityMul * window.KM_TO_UNITS },
          uGlow: { value: 0 },
          uSag: { value: cfg.streak.sag },
          uWob: { value: 1 },
          uCone: { value: 0 },
          uHotPx: { value: 40 },
          uBend: { value: cfg.streak.bend },
          uGrav: { value: 1 },
          uRagS: { value: 0 }
        };
        const cu = {
          ...u,
          uVol: noiseVol,
          uCam: { value: new THREE.Vector3() },
          uSoft: { value: 0 },
          uWarm: { value: 0 },
          uJag: { value: 0 },
          uPuff: { value: 0 },
          uCoreSm: { value: 0 },
          uDet: { value: 1 },
          uBlob: { value: Array.from({ length: 10 }, () => new THREE.Vector4()) },
          uSootB: { value: Array.from({ length: 4 }, () => new THREE.Vector4()) },
          uSigma: { value: 1 }, uErode: { value: 0 }, uEvo: { value: 0 }, uSeed: { value: 0 }, uSoot: { value: 0 }, uFade: { value: 0 }, uSteps: { value: 24 }
        };
        const fu = { uSize: { value: 0.001 }, uK: { value: 0 }, uHalo: { value: 1 }, uWarm: { value: 0 }, uFk: { value: 0 }, uJag: { value: 0 }, uRay: { value: 0 }, uSoftPop: { value: 0 } };
        const su = { uSize: { value: 0.001 }, uK: { value: 0 }, uW: { value: 0.022 }, uHazeSunDir: shared.uHazeSunDir };
        const cloud = new THREE.Mesh(ball, new THREE.ShaderMaterial({ uniforms: cu, vertexShader: cloudVert, fragmentShader: cloudFrag, ...base, blending: THREE.NormalBlending }));
        const sg = new THREE.InstancedBufferGeometry();
        sg.setIndex(idx);
        sg.setAttribute('position', ribPos);
        for (const n of ['iA', 'iB', 'iC']) sg.setAttribute(n, attr(THREE.InstancedBufferAttribute, cfg.maxStreaks));
        sg.instanceCount = cfg.maxStreaks;
        const streaks = new THREE.Mesh(sg, new THREE.ShaderMaterial({ uniforms: u, vertexShader: streakVert, fragmentShader: streakFrag, ...base, side: THREE.DoubleSide, blending: THREE.NormalBlending }));
        const pg = new THREE.BufferGeometry();
        pg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(cfg.maxPoints * 3), 3));
        for (const n of ['aA', 'aB', 'aC']) pg.setAttribute(n, attr(THREE.BufferAttribute, cfg.maxPoints));
        const points = new THREE.Points(pg, new THREE.ShaderMaterial({ uniforms: u, vertexShader: ptVert, fragmentShader: ptFrag, ...base, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
        const shock = new THREE.Mesh(quad, new THREE.ShaderMaterial({ uniforms: su, vertexShader: quadVert, fragmentShader: shockFrag, ...base, blending: THREE.NormalBlending }));
        const flash = new THREE.Mesh(quad, new THREE.ShaderMaterial({ uniforms: fu, vertexShader: quadVert, fragmentShader: flashFrag, ...base, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
        const group = new THREE.Group();
        group.visible = false;
        skipHiddenMatrices(group);
        for (const m of [cloud, streaks, points, shock, flash]) {
          m.frustumCulled = false;
          m.raycast = () => {};
          group.add(m);
        }
        this.atmoGroup.add(group);
        // origin, dir, p — в том же виде, что у гало Типа C: их читает авто-отъезд камеры
        this.atmoPool.push({ retire: 0, group, cloud, streaks, points, shock, flash, u, cu, fu, su, origin: new THREE.Vector3(), dir: new THREE.Vector3(0, 1, 0), age: 0, fresh: false, life: 1, q: {}, p: {} });
      }
      this._atmoWarm = 3; // первые кадры собирают шейдеры заранее, а не в миг перехвата
    }

    // Бесшовный объёмный шум «цветной капусты»: выпуклые ячейки трёх размеров (1 — вершина бугра, 0 — впадина)
    _makeBillowVolume() {
      const N = 48;
      const out = new Float32Array(N * N * N);
      let amp = 0.6;
      for (const C of [3, 6, 12]) {
        const pt = new Float32Array(C * C * C * 3);
        for (let i = 0; i < pt.length; i++) pt[i] = Math.random();
        for (let z = 0, o = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, o++) {
          const fx = (x / N) * C, fy = (y / N) * C, fz = (z / N) * C;
          const cx = fx | 0, cy = fy | 0, cz = fz | 0;
          let best = 9;
          for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
            const q = (((cz + k + C) % C) * C * C + ((cy + j + C) % C) * C + ((cx + i + C) % C)) * 3;
            const dx = cx + i + pt[q] - fx, dy = cy + j + pt[q + 1] - fy, dz = cz + k + pt[q + 2] - fz;
            const d = dx * dx + dy * dy + dz * dz;
            if (d < best) best = d;
          }
          out[o] += amp * Math.max(0, 1 - best);
        }
        amp *= 0.45;
      }
      const data = new Uint8Array(out.length);
      for (let i = 0; i < out.length; i++) data[i] = Math.min(255, (out[i] / 0.99) * 255);
      const t = new THREE.DataTexture3D(data, N, N, N);
      t.format = THREE.RedFormat;
      t.type = THREE.UnsignedByteType;
      t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; // объём бесшовный; край клуба обнуляет сам шейдер
      t.minFilter = t.magFilter = THREE.LinearFilter;
      t.unpackAlignment = 1;
      t.needsUpdate = true;
      return t;
    }

    // Обычный симулятор: не трейлер и не сцена Power
    _simFxOn() {
      return !this.powerRunning && !this.trailerRunning && !(this.power4 && this.power4.active);
    }

    // Смотровая точка замедления, один раз при входе. Угол пользователя сохраняется (наклон тот же, курс тот же);
    // курс доворачивается только если ракеты летят почти вдоль взгляда и не разошлись бы по сторонам кадра (< 50°).
    // Дистанция — такая, чтобы обе ракеты оказались у краёв кадра, а точка встречи — в центре
    _enterSlowMoView(mid, a, b) {
      this.slowMoUserAim = false;
      this.slowMoFromFollow = this.focusedThreatId !== null;
      const midAltKm = (mid.y || 0) / window.KM_TO_UNITS;
      const lineYaw = Math.atan2(b.x - a.x, b.z - a.z);
      if (this.powerRunning || this.trailerRunning) {
        // Сценарии «Power» и трейлер — прежний боковой ракурс
        this.slowMoYaw = lineYaw + Math.PI * 0.5;
        this.slowMoPitch = midAltKm > 25 ? -0.035 : -0.075;
        this.slowMoDist = 0.024;
        return;
      }
      // Один и тот же ракурс для всех перехватов: строго сбоку от линии сближения (боковой вектор = линия × вертикаль),
      // чуть ниже точки встречи и со взглядом вверх. Ракеты входят с левого и правого краёв и сходятся в центре.
      // Почти отвесное сближение боковой стороны не задаёт: тогда берём направление скоростей, иначе текущий взгляд
      const C = SIM_SLOWMO_FX_CONFIG;
      const cur = this.camState.yaw;
      const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
      const len = Math.hypot(dx, dy, dz) || 1e-6;
      let line = lineYaw;
      if (Math.hypot(dx, dz) < len * 0.15) {
        const ic = this.interceptors.find((i) => i.alive && i.pos === a);
        const v = ic && ic.velDir;
        line = v && Math.hypot(v.x, v.z) > 0.15 ? Math.atan2(v.x, v.z) : cur + Math.PI * 0.5;
      }
      // из двух боковых сторон — та, что ближе к нынешнему взгляду: камера поворачивается меньше
      let turn = (line + Math.PI * 0.5 - cur) % (Math.PI * 2);
      if (turn > Math.PI) turn -= Math.PI * 2;
      if (turn < -Math.PI) turn += Math.PI * 2;
      if (Math.abs(turn) > Math.PI * 0.5) turn -= Math.sign(turn) * Math.PI;
      this.slowMoYaw = cur + turn;
      this.slowMoPitch = C.viewPitch;
      // дистанция: в момент входа обе ракеты стоят у краёв кадра
      const tanV = Math.tan((this.camera.fov * Math.PI) / 360);
      const tanH = tanV * this.camera.aspect;
      const rx = Math.cos(this.slowMoYaw), rz = -Math.sin(this.slowMoYaw);
      const ha = Math.abs((a.x - mid.x) * rx + (a.z - mid.z) * rz);
      const hb = Math.abs((b.x - mid.x) * rx + (b.z - mid.z) * rz);
      const va = Math.abs(a.y - mid.y), vb = Math.abs(b.y - mid.y);
      const need = Math.max(Math.max(ha, hb) / tanH, Math.max(va, vb) / tanV) * C.viewMargin;
      this.slowMoDist = Math.max(C.viewDist[0], Math.min(C.viewDist[1], need));
    }

    // Плавный перелёт камеры от того, что сейчас на экране, к новому положению camState
    // steady: точка встречи едет к центру кадра равномерно по углу, а не рывком в конце наезда
    _startCamBlend(sec, steady = false) {
      if (!this._simFxOn() || !this._camShownOk) return;
      this._camBlendSteady = steady;
      Object.assign(this._camBlend, this._camShown);
      this._camBlendDur = sec;
      this._camBlendT = 0;
    }

    _blendedCam(dt) {
      const out = this._camShown;
      const to = this.camState;
      if (this._camBlendT < this._camBlendDur && this._simFxOn() && !this.dragMode) {
        this._camBlendT += dt;
        const k = Math.min(1, this._camBlendT / this._camBlendDur);
        const q = k * k * k * (k * (k * 6 - 15) + 10);
        const f = this._camBlend;
        const d = f.distance * Math.pow(to.distance / f.distance, q);
        // Точка взгляда переезжает вместе с изменением дистанции: вблизи объект не выскакивает из кадра
        const span = to.distance - f.distance;
        const w = this._camBlendSteady && span < 0 ? 1 - ((1 - q) * d) / f.distance
          : Math.abs(span) > 0.05 * f.distance ? Math.min(1, Math.max(0, (d - f.distance) / span)) : q;
        let dy = (to.yaw - f.yaw) % (Math.PI * 2);
        if (dy > Math.PI) dy -= Math.PI * 2;
        if (dy < -Math.PI) dy += Math.PI * 2;
        out.yaw = f.yaw + dy * q;
        out.pitch = f.pitch + (to.pitch - f.pitch) * q;
        out.distance = d;
        out.targetX = f.targetX + (to.targetX - f.targetX) * w;
        out.targetY = f.targetY + (to.targetY - f.targetY) * w;
        out.targetZ = f.targetZ + (to.targetZ - f.targetZ) * w;
      } else {
        this._camBlendT = this._camBlendDur;
        out.yaw = to.yaw;
        out.pitch = to.pitch;
        out.distance = to.distance;
        out.targetX = to.targetX;
        out.targetY = to.targetY;
        out.targetZ = to.targetZ;
      }
      this._camShownOk = true;
      return out;
    }

    // Какой эффект рисует перехват: класс ПВО для атмосферного или null — гало Типа C
    _atmoInterceptClass(sysId, altKm) {
      const cfg = ATMOSPHERIC_INTERCEPT_VFX_CONFIG;
      if (sysId === 'arrow-3') return altKm < EXO_INTERCEPT_HALO_CONFIG.minAltKm ? 'arrow-2' : null;
      if (altKm >= cfg.exoAltKm) return null;
      return cfg.classes[sysId] ? sysId : 'iron-dome'; // лазер и прочие — как малый перехват
    }

    _atmoAt(alts, table, altKm) {
      if (altKm <= alts[0]) return table[0];
      for (let i = 1; i < alts.length; i++) {
        if (altKm <= alts[i]) return table[i - 1] + ((table[i] - table[i - 1]) * (altKm - alts[i - 1])) / (alts[i] - alts[i - 1]);
      }
      return table[table.length - 1];
    }

    // Единичный вектор от точки встречи назад вдоль пройденного пути (obj.pts); false — путь слишком короткий
    _atmoBackDir(obj, pos, out) {
      const pts = obj && obj.pts;
      if (!pts) return false;
      for (let i = pts.length - 1; i >= 0; i--) {
        out.copy(pts[i]).sub(pos);
        if (out.lengthSq() > 1e-4) {
          out.normalize();
          return true;
        }
      }
      return false;
    }

    // Промах: перехватчик самоликвидируется — небольшой, но заметный клуб (меньше и короче, чем при попадании)
    _spawnMissBurst(pos, ic) {
      if (this.plumeAudio) this.plumeAudio.kill(ic, pos.x, pos.y, pos.z);
      ic.burst = pos;
      const sys = ic.system.typeId || ic.system.id;
      const altKm = pos.y / window.KM_TO_UNITS;
      if (this._useGameHalo(sys, altKm)) { // самоликвидация «Хец» на высоте — тот же стиль
        this._spawnExoInterceptHalo(pos, ic.velDir || null, sys, ic, null);
        if (this.soundEnabled && this._ensureRocketAudio()) this.interceptAudio.emit(pos.x, pos.y, pos.z, altKm, sys === 'arrow-3' ? 'arrow-3' : 'arrow-2', 0.55);
        return;
      }
      const cls = this._atmoInterceptClass(sys, altKm);
      if (!cls || !this.atmoPool) { this._spawnParticle(pos, new THREE.Vector3(), 0xffb703, 0.002, 0.012, 0.45, true, 0.85); return; }
      this._spawnAtmoIntercept(pos, cls, 'other', ic.velDir || null, null, ic);
      const q = this.atmoActive[this.atmoActive.length - 1].q;
      q.r0 *= 0.55; q.r1 *= 0.55; q.rb *= 0.55; q.life *= 0.5;
      if (this.soundEnabled && !this.trailerRunning && this._ensureRocketAudio()) {
        this.interceptAudio.emit(pos.x, pos.y, pos.z, altKm, sys === 'davids-sling' || sys === 'arrow-2' ? sys : 'iron-dome', 0.55);
      }
    }

    _spawnAtmoIntercept(pos, cls, modelType, impulse, threat, ic) {
      if (!this.atmoPool) return;
      const cfg = ATMOSPHERIC_INTERCEPT_VFX_CONFIG;
      const P = cfg.classes[cls];
      const tgt = cfg.targets[modelType] || cfg.targets.other;
      const U = window.KM_TO_UNITS;
      const altKm = pos.y / U;
      const rnd = (r) => r[0] + (r[1] - r[0]) * Math.random();
      const cnt = (r) => Math.round(rnd(r));
      let e = this.atmoPool.pop();
      if (!e) {
        // Пул исчерпан (запас не успел растаять): самое поблёкшее событие
        let bi = 0;
        const worn = (x) => x.retire + x.age / x.life;
        for (let i = 1; i < this.atmoActive.length; i++) {
          if (worn(this.atmoActive[i]) > worn(this.atmoActive[bi])) bi = i;
        }
        e = this.atmoActive[bi];
        // ещё виден — не стираем его ради нового: новый перехват обходится вспышкой
        if (e.retire < 0.95 && e.age < 0.95 * e.life) { this._spawnParticle(pos, new THREE.Vector3(), 0xffb703, 0.002, 0.012, 0.45, true, 0.85); return; }
        this.atmoActive.splice(bi, 1);
      }
      const T = this._atmoTmp;
      e.retire = 0;
      const q = e.q;
      const vary = P.vary || 0;
      const jit = vary ? 1 - vary + 2 * vary * Math.random() : 0.9 + 0.2 * Math.random();
      const agl = Math.max(0.03, (pos.y - this.getTerrainY(pos.x, pos.z)) / U);
      q.P = P;
      q.altKm = altKm;
      e.jag = true; // все перехваты в воздухе выглядят как в Power 5: неровная вспышка, свет внутри клуба, без кольца ряби
      q.r0 = Math.min(this._atmoAt(P.altKm, P.rStartKm, altKm) * jit, agl * 0.8);
      q.r1 = Math.max(q.r0, Math.min(this._atmoAt(P.altKm, P.rEndKm, altKm) * jit, agl)); // низко над землёй клуб не уходит под рельеф
      // В замедленном кинокадре камера стоит в 96 м: клуб раскрывается до rStartKm, чтобы её не накрыло сразу
      q.rb = q.r0 + (q.r1 - q.r0) * (this.cinematicIntercept && this.slowMoHoldTimer > 0 ? 0 : cfg.cloud.blastFrac);
      q.life = this._atmoAt(P.altKm, P.cloudLifeSec, altKm) * (vary ? 1 + vary * (Math.random() - 0.5) : jit);
      q.dens = this._atmoAt(P.altKm, P.density, altKm) * (1 - vary * Math.random());
      q.soft = P.soft ? 0.6 + 0.8 * Math.random() : 0;
      q.soot = Math.min(0.95, P.soot * tgt.soot);
      q.damp = Math.min(1, Math.max(0, (cfg.shock.fadeAltKm[1] - altKm) / (cfg.shock.fadeAltKm[1] - cfg.shock.fadeAltKm[0]))); // влажный плотный воздух
      const rho = Math.exp(-altKm / 7.6);
      const beta = cfg.streak.dragPerSec[0] + (cfg.streak.dragPerSec[1] - cfg.streak.dragPerSec[0]) * Math.sqrt(rho);
      const imp = T.imp.set(0, 0, 0);
      if (impulse && impulse.lengthSq() > 1e-12) imp.copy(impulse).normalize();
      e.origin.copy(pos);
      e.calm = cls === 'iron-dome' ? 1 : 0;
      e.long = cls === 'davids-sling' ? 1 : 0;
      if (imp.lengthSq() > 0) e.dir.copy(imp);
      else e.dir.set(0, 1, 0);
      e.age = 0;
      e.fresh = true;
      e.u.uAltKm.value = e.cu.uAltKm.value = altKm;

      const d = T.d;
      const dirRnd = () => {
        do d.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
        while (d.lengthSq() > 1 || d.lengthSq() < 0.02);
        return d.normalize();
      };
      // Клуб: ядро у центра (без дырки) и шары вокруг, разнесены по золотому углу с разбросом
      const B = e.cu.uBlob.value;
      const nB = Math.min(10, cnt(P.puffs));
      const ph = Math.random() * 6.283;
      // Каждый клуб вытянут по-своему: сплюснутый, косой или почти круглый
      const ax = 1 - vary * 1.3 * Math.random(), ay = 1 - vary * 1.3 * Math.random(), az = 1 - vary * 1.3 * Math.random();
      for (let i = 0; i < 10; i++) {
        if (i >= nB) { B[i].set(0, 0, 0, 0); continue; }
        if (i === 0) { B[0].set(0, 0, 0, 0.3); continue; }
        const y = 1 - (2 * (i - 0.5)) / (nB - 1);
        const h = Math.sqrt(Math.max(0, 1 - y * y));
        d.set(Math.cos(ph + i * 2.4) * h, y, Math.sin(ph + i * 2.4) * h);
        d.x += (Math.random() - 0.5) * 0.7; d.y += (Math.random() - 0.5) * 0.7; d.z += (Math.random() - 0.5) * 0.7;
        d.normalize().multiplyScalar(0.3 + 0.27 * Math.random());
        d.addScaledVector(imp, P.stretch * d.dot(imp) + 0.05);
        d.x *= ax; d.y *= ay; d.z *= az;
        const r = Math.min(vary ? 0.09 + 0.29 * Math.random() : 0.15 + 0.2 * Math.random(), 0.88 - d.length());
        B[i].set(d.x, d.y, d.z, r);
      }
      // Копоть: внутри и ниже центра
      const S = e.cu.uSootB.value;
      const nS = cnt(P.sootPuffs);
      for (let i = 0; i < 4; i++) {
        if (i >= nS) { S[i].set(0, 0, 0, 0); continue; }
        dirRnd().multiplyScalar(0.16 + 0.26 * Math.random());
        S[i].set(d.x, d.y * 0.6 - 0.26, d.z, 0.18 + 0.14 * Math.random());
      }
      e.cu.uSeed.value = Math.random() * 7;

      // «Усы» и их раскалённые концы
      const A = e.streaks.geometry.attributes;
      const Q = e.points.geometry.attributes;
      const nStreak = Math.min(cfg.maxStreaks - 2, cnt(P.streaks));
      const FX = SIM_SLOWMO_FX_CONFIG;
      const simFx = this._simFxOn();
      const lenCap = simFx && this.savedCamBeforeSlowMo && altKm < EXO_INTERCEPT_HALO_CONFIG.minAltKm ? FX.streakMaxKm * U : Infinity;
      e.u.uSag.value = P.sag !== undefined ? P.sag : cfg.streak.sag;
      e.u.uWob.value = P.wobble !== undefined ? P.wobble : 1;
      e.u.uCone.value = P.cone || 0;
      e.u.uHotPx.value = P.hotPx || 40;
      e.u.uBend.value = P.bend !== undefined ? P.bend : cfg.streak.bend;
      e.u.uGrav.value = P.grav !== undefined ? P.grav : 1;
      e.u.uRagS.value = P.ragged || 0;
      let sMax = 0;
      let np = 0;
      const seedDir = Math.random() * 6.283;
      for (let i = 0; i < cfg.maxStreaks; i++) {
        if (i < nStreak) {
          // Равномерный по сфере веер с разбросом: пучков и пустых секторов нет, но и симметрии нет
          const y = 1 - (2 * (i + 0.5)) / nStreak;
          const h = Math.sqrt(1 - y * y);
          T.v.set(Math.cos(seedDir + i * 2.4) * h, y, Math.sin(seedDir + i * 2.4) * h);
          dirRnd().multiplyScalar(0.55).add(T.v).addScaledVector(imp, cfg.streak.impulseBias).normalize();
          if (P.upScale !== undefined && d.y > 0) { d.y *= P.upScale; d.normalize(); }
          const k = Math.random();
          const L = Math.min(lenCap * (0.6 + 0.4 * k), (P.streakKm[0] + (P.streakKm[1] - P.streakKm[0]) * k) * U * (P.upScale !== undefined ? 1 - 0.4 * Math.max(0, d.y) : 1));
          const fly = P.streakFlySec[0] + (P.streakFlySec[1] - P.streakFlySec[0]) * (0.6 * k + 0.4 * Math.random());
          const life = rnd(P.streakLifeSec);
          const sm = Math.max(0.8, life - fly); // дым каждой точки живёт sm, весь след — life
          const w = rnd(P.streakWidthKm) * U;
          A.iA.setXYZW(i, d.x, d.y, d.z, L);
          A.iB.setXYZW(i, fly, beta, w, Math.random());
          A.iC.setXYZW(i, 0, sm, P.streakAlpha * (0.55 + 0.45 * Math.random()) * (simFx ? FX.streakAlphaMul : 1), 0);
          sMax = Math.max(sMax, fly + sm);
          Q.aA.setXYZW(np, d.x, d.y, d.z, L);
          Q.aB.setXYZW(np, fly, beta, w * 0.4, Math.random());
          Q.aC.setXYZW(np++, 0, P.hotSec ? rnd(P.hotSec) : 0.2 + 0.4 * Math.random(), 0.9, 0);
        } else if (i < nStreak + 2) {
          // Стык: дымный хвост от центра назад по пути — только если двигатель ещё дымил в миг встречи.
          // Топливо кончилось раньше (или это БПЛА / крылатая) — дымного шлейфа у взрыва нет
          const own = i === nStreak;
          const src = own ? ic : threat;
          const ok = !!(src && src._solid && src._solid.on) && this._atmoBackDir(src, pos, d);
          const life = 20 + 12 * Math.random();
          A.iA.setXYZW(i, d.x, d.y, d.z, Math.max(q.r0 * 3.2, P.streakKm[0] * 1.3) * U);
          A.iB.setXYZW(i, 1, 1, P.streakWidthKm[1] * 0.9 * U, Math.random());
          A.iC.setXYZW(i, 1, ok ? life : 0, P.streakAlpha * 0.85, 0);
          if (ok) sMax = Math.max(sMax, life);
        } else A.iC.setXYZW(i, 0, 0, 0, 0);
      }
      const nCold = simFx ? 0 : Math.min(cnt(P.debris), cfg.maxPoints - np - tgt.sparks); // тёмные «горошины» вокруг клуба убраны
      for (let i = 0; i < nCold; i++) {
        dirRnd().addScaledVector(imp, cfg.streak.impulseBias).normalize();
        Q.aA.setXYZW(np, d.x, d.y, d.z, rnd(P.debrisKm) * U);
        Q.aB.setXYZW(np, 1.5, beta * 0.6, rnd(cfg.debris.sizeKm) * U * (P.flashKm > 0.2 ? 2.5 : 1), Math.random());
        Q.aC.setXYZW(np++, 1, 5 + 4 * Math.random(), 0.9, 0);
      }
      for (let i = 0; i < tgt.sparks; i++) {
        dirRnd();
        Q.aA.setXYZW(np, d.x, d.y, d.z, rnd(P.debrisKm) * 1.2 * U);
        Q.aB.setXYZW(np, 1.2, beta, 0.0016 * U, Math.random());
        Q.aC.setXYZW(np++, 2, 0.6 + 1.3 * Math.random(), 0.8, 0);
      }
      for (; np < cfg.maxPoints; np++) Q.aC.setXYZW(np, 0, 0, 0, 0);
      A.iA.needsUpdate = A.iB.needsUpdate = A.iC.needsUpdate = true;
      Q.aA.needsUpdate = Q.aB.needsUpdate = Q.aC.needsUpdate = true;
      q.streakEnd = sMax;
      // Обычная игра: клуб живёт на ~12% дольше самого долгого дымного следа, который в него приходит
      const tailSec = Math.max(ic && ic._solid ? ic._solid.life : 0, threat && threat._solid ? threat._solid.life : 0);
      e.hold = Math.max(58, tailSec * 1.12);
      e.tail = tailSec;
      const game = this._simFxOn();
      e.life = Math.max(game ? e.hold : q.life, sMax);
      e.group.visible = true;
      this.atmoActive.push(e);

      // Выше 28 км замедленный кинокадр отъезжает точно так же, как раньше с гало
      if (altKm >= EXO_INTERCEPT_HALO_CONFIG.minAltKm) {
        this._fillExoDollyParams(e.p, altKm, impulse);
        this._startExoDolly(e, pos);
      }
    }

    _updateAtmoIntercepts(simDt) {
      if (!this.atmoPool) return;
      if (this._atmoWarm > 0) {
        this._atmoWarm--;
        const w = this.atmoPool[0];
        if (w && !this.atmoActive.length) {
          w.group.visible = this._atmoWarm > 0;
          for (const m of w.group.children) m.visible = true;
        }
      }
      if (!(simDt > 0)) return;
      const cfg = ATMOSPHERIC_INTERCEPT_VFX_CONFIG;
      // Держим запас свободных мест: лишние старые клубы начинают таять заранее
      const reserve = this.touchUi ? 10 : 40;
      let free = this.atmoPool.length;
      for (let i = 0; i < this.atmoActive.length; i++) if (this.atmoActive[i].retire > 0) free++;
      while (free < reserve) {
        let old = null;
        for (let i = 0; i < this.atmoActive.length; i++) {
          const e = this.atmoActive[i];
          if (!(e.retire > 0) && (!old || e.age / e.life > old.age / old.life)) old = e;
        }
        if (!old) break;
        old.retire = 1e-6;
        free++;
      }
      for (let i = this.atmoActive.length - 1; i >= 0; i--) {
        const e = this.atmoActive[i];
        if (e.retire > 0) e.retire += simDt / cfg.retireSec;
        // Удар случился внутри этого кадра: на Time-Warp первый кадр показывает пик вспышки, а не перескакивает её
        e.age += e.fresh ? Math.min(simDt, ATMOSPHERIC_INTERCEPT_VFX_CONFIG.coreFlash.peakSec) : simDt;
        e.fresh = false;
        if (e.age >= e.life || e.retire >= 1) {
          e.group.visible = false;
          e.retire = 0;
          this.atmoActive.splice(i, 1);
          this.atmoPool.push(e);
        }
      }
    }

    _resetAtmoIntercepts() {
      if (!this.atmoPool) return;
      while (this.atmoActive.length) {
        const e = this.atmoActive.pop();
        e.group.visible = false;
        e.age = 0;
        e.retire = 0;
        this.atmoPool.push(e);
      }
    }

    // После установки камеры: размеры, прозрачность и свет по возрасту события. Без аллокаций
    _drawAtmoIntercepts() {
      if (!this.atmoPool || !this.atmoActive.length) return;
      const cfg = ATMOSPHERIC_INTERCEPT_VFX_CONFIG;
      const U = window.KM_TO_UNITS;
      const cam = this.camera;
      const camKm = Math.max(0, cam.position.y / U);
      const ss = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
      const px = this.renderer.domElement.height / (2 * Math.tan((cam.fov * Math.PI) / 360));
      this.atmoU.uFade.value = this._simFxOn() ? 1 : 0;
      this.atmoU.uPx.value = px;
      const day = ss(-0.12, 0.18, this.atmoU.uHazeSunDir.value.y);
      const dark = 1 - day * (1 - ss(12, 60, camKm));
      const steps = cfg.steps[this.touchUi ? 1 : 0];
      const C = cfg.cloud;
      const F = cfg.coreFlash;
      const simFx = this._simFxOn();
      for (let i = 0; i < this.atmoActive.length; i++) {
        const e = this.atmoActive[i];
        const q = e.q;
        const P = q.P;
        const t = e.age;
        const x = Math.min(1, t / q.life);
        // Радиус: мгновенный рывок взрыва до rb, затем медленное расширение до rEndKm
        const burst = q.rb * (C.startFrac + (1 - C.startFrac) * (1 - Math.exp(-t / C.burstTauSec)));
        const rKm = burst + (q.r1 - q.rb) * Math.pow(x, 0.7);
        // Обычная игра: первые 2 с клуб компактный, затем за полминуты расползается втрое-вчетверо и растворяется
        const sim = !this.powerRunning;
        const rKmF = sim ? Math.min(Math.max(rKm, burst * (1 + 2.2 * ss(2, 26, t))), burst * 3.8) : rKm;
        const game = sim && !this.trailerRunning && !(this.power4 && this.power4.active);
        // Обычная игра: взрывное раскрытие за 0,2 с (1-(1-t)^4, дым тормозит о воздух), потом медленное расплывание (gameGrow)
        const pop4 = 1 - Math.pow(1 - Math.min(1, t / 0.2), 4);
        let R = game ? 0.8 * q.rb * (0.15 + 0.85 * pop4) * (1 + C.gameGrow * (1 - Math.exp(-Math.max(0, t - 0.2) / C.gameGrowSec))) * U : rKmF * U;
        // Тот же ветер, что у дыма следов (solid-plume.js), и лёгкий подъём тёплого клуба
        const W = window.SMOKE_WIND_CONFIG;
        const wind = ((W.baseMs + Math.min(q.altKm, 14) * W.perKmMs) / 1000) * U * (t - W.rampSec * (1 - Math.exp(-t / W.rampSec)));
        const rise = 0.012 * U * (1 - Math.exp(-t / 6));
        if (this.powerRunning || !this.solidPlume) e.group.position.set(e.origin.x + wind, e.origin.y + rise, e.origin.z + wind * 0.25);
        else { // обычная игра: тот же снос ветром, что у конца следа
          const d = this.solidPlume.driftAt(e.origin.x, e.origin.y, e.origin.z, t, e.calm, e.long, e.group.position);
          d.x += e.origin.x; d.y += e.origin.y + rise; d.z += e.origin.z;
        }
        e.u.uAge.value = t;
        e.u.uCloudR.value = R;
        const rel = e.u.uCamRel.value.copy(cam.position).sub(e.group.position);
        const dist = Math.max(1e-6, rel.length());
        const slowFx = simFx && q.altKm < EXO_INTERCEPT_HALO_CONFIG.minAltKm && (this.savedCamBeforeSlowMo || this._camBlendT < this._camBlendDur);
        if (slowFx) {
          R = Math.min(R, dist * SIM_SLOWMO_FX_CONFIG.cloudRadiusPerDist);
          e.u.uCloudR.value = R;
        }

        const cu = e.cu;
        e.cloud.visible = game ? t < e.hold : x < 1 && !(sim && t >= 60);
        // Растяжение по ветру сдвига (по осям мира, чтобы не сбить освещение клуба)
        let stx = 1, stz = 1;
        if (sim) {
          const wx = e.group.position.x - e.origin.x, wz = e.group.position.z - e.origin.z;
          const wl = Math.hypot(wx, wz);
          if (wl > 1e-6) { const k = (game ? C.gameShear : 0.45) * ss(3, 25, t); stx += k * Math.abs(wx) / wl; stz += k * Math.abs(wz) / wl; }
        }
        e.cloud.scale.set(R * stx, R, R * stz);
        // Камера внутри клуба — рисуем дальнюю стенку сферы, снаружи — ближнюю
        e.cloud.material.side = dist < R * 1.1 ? THREE.BackSide : THREE.FrontSide;
        cu.uCam.value.copy(rel).divideScalar(R);
        cu.uCam.value.x /= stx;
        cu.uCam.value.z /= stz;
        cu.uCamRel.value.copy(rel);
        const thin = Math.pow(q.rb / Math.max(q.rb, rKmF), 0.9); // дым разрежается с расширением
        cu.uSigma.value = C.sigma * q.dens * thin * (q.soft ? 1 - 0.6 * ss(0.03, 0.8, x) : 1); // мягкий клуб, расходясь, начинает просвечивать
        cu.uSoft.value = q.soft * (0.05 + 0.3 * ss(0, 0.5, x));
        cu.uErode.value = 0.75 * x * x + 0.25 * x + (sim ? 0.3 * ss(3, 30, t) : 0);
        if (sim) cu.uSoft.value = Math.max(cu.uSoft.value, 0.35 * ss(2, 25, t));
        cu.uPuff.value = game ? 1 : 0;
        cu.uCoreSm.value = 1 - ss(3, 10, t);
        cu.uDet.value = ss(12, 110, (R / dist) * px); // на маленьком клубе мелкие «кочаны» превращались в крупу
        if (game) { // первые ~7 с плотный, дальше края рыхлеют
          const aged = ss(7, Math.max(30, 0.75 * e.hold), t); // рыхлеет в темпе своего следа
          // плотный клуб — только в плотном воздухе; выше (плотность из таблицы падает) дым жидкий и рыхлый
          const thick = ss(0.3, 0.85, q.dens);
          const loose = Math.max(cu.uSigma.value, C.sigma * Math.max(0.6, q.dens) * (1.5 - 0.6 * aged)); // наверху клуб жидкий, но виден
          cu.uSigma.value = loose + (C.sigma * Math.max(1, q.dens) * (2.4 - 1.5 * aged) - loose) * thick;
          cu.uSoft.value = 0.18 * aged + 0.3 * (1 - thick);
          cu.uErode.value = 0.1 * Math.min(1, t / e.hold) + 0.45 * aged + 0.15 * (1 - thick);
        }
        cu.uEvo.value = 0.05 * (1 - Math.exp(-t / 1.5)) + t * 0.006;
        cu.uSoot.value = q.soot * Math.exp(-t / C.sootLifeSec);
        const ff = P.fadeFrom || C.fadeFrom;
        const f = Math.max(0, (x - ff) / (1 - ff));
        const slow = this.power4 && this.power4.active && this.power4.slowScale ? this.power4.slowScale() : 1; // замедление внутри сцены
        const born = P.bornSec && e.jag ? P.bornSec * slow : P.bornSec; // в замедлении клуб появляется без паузы
        cu.uFade.value = (born ? ss(born * 0.5, born * 2, t) : ss(0, 0.02, t + 0.006)) * Math.pow(1 - f * f, 1.5) * (0.55 + 0.45 * Math.min(1, q.dens * 1.6)) * (sim ? (1 - 0.45 * ss(6, 35, t)) * (1 - ss(30, 60, t)) : 1);
        if (game) cu.uFade.value = (born ? ss(born * 0.5, born * 2, t) : ss(0, 0.02, t + 0.006)) * (0.75 + 0.22 * ss(0.3, 0.85, q.dens)) * (1 - 0.3 * ss(10, 0.6 * e.hold, t)) * (1 - ss(0.82 * e.hold, e.hold, t));
        if (e.retire > 0) cu.uFade.value *= 1 - Math.min(1, e.retire) * Math.min(1, e.retire) * (3 - 2 * Math.min(1, e.retire));
        cu.uSteps.value = Math.max(q.soft || game ? 30 : 10, Math.min(game ? 70 : steps, (R / dist) * px * 0.5));
        const glow = Math.exp(-t / (P.glowSec || C.glowSec)) * (0.75 + 1.05 * dark) + 0.05 * Math.exp(-t / 0.5);
        const warm = P.warm || 0.8; // тёплый цвет вспышки «Купола» у всех комплексов
        cu.uWarm.value = warm * (1 - ss(0.08, 0.35, t)) * (e.jag ? 0.4 : 1);
        cu.uGlow.value = e.u.uGlow.value = e.jag ? glow * 0.7 : glow;
        cu.uJag.value = e.jag ? 1 : 0;

        // Вспышка
        const pk = P.flashPeakSec || F.peakSec;
        let fk = t < pk ? ss(0, pk, t + pk * 0.5) : Math.exp(-(t - pk) / (P.flashSec * 0.3)) * (1 - ss(0.7, 1, t / P.flashSec));
        e.flash.visible = t < P.flashSec;
        e.fu.uJag.value = e.jag ? 1 : 0;
        if (e.jag) { // вспышка идёт по штатным кривым, но по времени показа
          const ts = t / slow;
          fk = ts < pk ? ss(0, pk, ts + pk * 0.5) : Math.exp(-(ts - pk) / (P.flashSec * 0.3)) * (1 - ss(0.7, 1, ts / P.flashSec));
          fk *= 1 - ss(0.05, 0.11, ts); // вспышка гаснет, пока клуб не вырос: кружка внутри него не остаётся
          e.flash.visible = ts < 0.11;
          e.fu.uRay.value = q.rb * 977 % 6.283; // у каждого подрыва свой контур
        }
        // Издалека вспышка — маленькая тёплая искра, а не яркое пятно; ближе ~3 км всё как было
        const away = ss(3, 30, dist / U);
        e.fu.uK.value = fk * (F.dayMul + (F.nightMul - F.dayMul) * dark) * (P.flashMul || 1) * (1 - 0.6 * away);
        e.fu.uHalo.value = (F.dayHalo + (F.nightHalo - F.dayHalo) * dark) * (1 - 0.8 * away);
        const fs = P.flashKm * U * (0.7 + 0.3 * fk) * (1 + 0.12 * dark);
        const H = this.renderer.domElement.height;
        e.fu.uSize.value = P.flashPx ? Math.min(Math.max(fs, (P.flashPx[0] * (1 - 0.75 * away) * H * dist) / px), (P.flashPx[1] * H * dist) / px) : Math.max(fs, (F.minPx * (1 - 0.5 * away) * dist) / px);
        if (e.jag) e.fu.uSize.value *= P.warm ? 2.6 : 1.4; // неровный контур в среднем уже круга; у крупных перехватов вспышка и так большая
        if (slowFx) e.fu.uSize.value = Math.min(e.fu.uSize.value, dist * SIM_SLOWMO_FX_CONFIG.flashSizePerDist);
        e.fu.uWarm.value = warm;
        e.fu.uFk.value = fk;
        e.fu.uSoftPop.value = game ? 1 : 0;
        if (game) { // вспышка: пик сразу, за 0,1 с погасла; дальше от камеры меньше и слабее, с 40 км не видна
          const att = 1 - ss(5, 40, dist / U);
          const pop = t < 0.018 ? 1 : Math.pow(Math.max(0, 1 - (t - 0.018) / 0.082), 3);
          e.flash.visible = t < 0.1 && att > 0.01;
          e.fu.uRay.value = (q.rb * 977 + e.origin.x * 53) % 6.283;
          e.fu.uK.value = pop * att;
          e.fu.uHalo.value = 1 - day; // ночью теплее
          e.fu.uSize.value = q.rb * U * 0.9 * (0.5 + 0.5 * att);
          cu.uGlow.value = e.u.uGlow.value = 0.35 * att * Math.max(0, 1 - t / 0.12); // короткий отсвет внутри дыма
          cu.uWarm.value = warm * att * (1 - ss(0.03, 0.14, t));
        }

        // Рябь сжатия
        const sx = t / P.shockSec;
        e.shock.visible = sx < 1 && q.damp > 0.01 && !e.jag; // кольцо ряби читалось как странный круг
        e.su.uSize.value = P.shockKm * U * (0.25 + 0.75 * Math.min(1, sx));
        e.su.uW.value = P.shockW || 0.022;
        e.su.uK.value = (P.shockAlpha !== undefined ? P.shockAlpha : cfg.shock.alpha) * q.damp * Math.pow(Math.max(0, 1 - sx), 1.5) * (1 - 0.7 * (1 - day));

        e.streaks.visible = t < q.streakEnd;
        e.points.visible = t < 9;

        // Низкий дым с высоты рисуется до слоя облаков, высокий при взгляде с земли — тоже: облака его закрывают
        const under = ((q.altKm < 6.5 && camKm > 8) || (q.altKm > 7.5 && camKm < 2.2)) && (!game || (this.showClouds && !e.tail)); // клуб со следом рисуется после следа
        // След ближе к камере, чем перехват: клуб рисуется до следов, и ближний дым его закрывает.
        // Клуб при этом пишет глубину, поэтому следы ЗА ним поверх не ложатся. Проверка раз в несколько кадров
        // Только в фильмах: обычной игре ответ не нужен, а перебор всех отрезков следа на 100 целях стоил до 25 мс на кадр
        if (!game && (!((this._atmoTick = (this._atmoTick || 0) + 1) % 7) || e.age < 0.1)) e.behind = !!(this.solidPlume && this.solidPlume.covers(e.group.position, R));
        const behind = !game && !under && e.behind && !slowFx; // в обычной игре клуб всегда после следов: иначе кончик ложился поверх // в кинокадре дым лежит поверх следа: ракета входит в клуб мягко
        const ro = under ? 13.92 : behind ? 22.8 : cfg.renderOrder;
        // Модели ракет — группы с порядком 20: клуб рисуется после них и закрывает их дымом.
        // Под слоем облаков он рисуется раньше моделей, поэтому там пишет глубину, пока плотный (вспышке в центре глубина не мешает)
        e.group.renderOrder = under || behind ? 0 : 20.5;
        // Клуб обычной игры глубину не пишет: даже его прозрачная кайма вырезала из следов куски
        e.cloud.material.depthWrite = !game && (under || behind) && t > P.flashSec && cu.uFade.value > 0.35;
        e.cloud.renderOrder = ro;
        e.streaks.renderOrder = game ? ro - 0.01 : ro + 0.01; // в игре «усы» под клубом, иначе чертят по нему
        e.points.renderOrder = ro + 0.02;
        e.shock.renderOrder = ro + 0.03;
        e.flash.renderOrder = ro + 0.04;
      }
    }

    // Обновление от simDt (стабильно на любом Time-Warp и при кинематографичном замедлении)
    _updateVacuumHalos(simDt) {
      // Первые кадры рисуем пустое гало: шейдеры собираются заранее, а не в миг отделения
      if (this._haloWarm > 0) this.haloPool[0].group.visible = this.plumePool[0].group.visible = --this._haloWarm > 0;
      if (!this.activeHalos || !this.activeHalos.length) return;
      for (let i = this.activeHalos.length - 1; i >= 0; i--) {
        const h = this.activeHalos[i];
        if (simDt > 0) h.age += simDt;
        if (h.age >= VACUUM_HALO_VFX_CONFIG.lifetimeSec) {
          this.activeHalos.splice(i, 1);
          this._releaseVacuumHalo(h);
          continue;
        }
      }
    }

    // Вызывается, когда камера уже стоит на месте этого кадра: ракета за кадр пролетает столько же, сколько до камеры,
    // и по прошлому положению камеры размер гало скакал бы от кадра к кадру (мерцание)
    _drawVacuumHalos() {
      if (!(this.activeHalos && this.activeHalos.length) && !(this.activePlumes && this.activePlumes.length)) return;
      // «День / ночь» по фону: та же логика высоты камеры, что и inGroundSky в шейдере атмосферы
      const camAltKm = Math.max(0, this.camera.position.y / window.KM_TO_UNITS);
      const t = Math.min(1, Math.max(0, (camAltKm - 10) / (68 - 10)));
      const groundSky = this.showAtmosphere ? 1 - t * t * (3 - 2 * t) : 0;
      const ovr = this.vacuumHaloNightOverride;
      this.haloSharedUniforms.uNight.value = ovr === null || ovr === undefined ? 1 - groundSky : Math.min(1, Math.max(0, ovr));
      this.haloSharedUniforms.uBrightness.value = VACUUM_HALO_VFX_CONFIG.brightness;
      for (const h of this.activeHalos) this._updateVacuumHaloInstance(h);
    }

    // ── VFX факела ЖРД (LIQUID_PLUME_VFX_CONFIG): собственный пул, uSunDir/uNight/uBrightness общие с гало ──
    _buildLiquidPlumePool() {
      const cfg = LIQUID_PLUME_VFX_CONFIG;
      const shared = this.haloSharedUniforms;

      // Объёмный веер за соплом: срез в z = 0, струя идёт в −Z до −1, форму «колокола» задаёт uBell. Луч собирает плотность,
      // поэтому края мягкие. Радиус и длина — разные масштабы группы, uCam уже в этих местных координатах
      const coneVert = `
        varying vec3 vP;
        #include <common>
        #include <logdepthbuf_pars_vertex>
        void main() {
          vP = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          #include <logdepthbuf_vertex>
        }
      `;
      const coneFrag = `
        uniform sampler2D uNoise;
        uniform vec3 uCam;
        uniform vec3 uSun;
        uniform float uOpacity;
        uniform float uScroll;
        uniform float uSeed;
        uniform float uNoiseScale;
        uniform float uSunGlow;
        uniform float uNight;
        uniform float uBrightness;
        uniform float uColorMix;
        uniform float uCore;
        uniform float uBell;
        uniform float uDayLen, uInL, uInW, uVeil, uVeilDay, uSoft;
        varying vec3 vP;
        #include <common>
        #include <logdepthbuf_pars_fragment>
        float tex(vec2 p) { return texture2D(uNoise, p).r; }
        void main() {
          #include <logdepthbuf_fragment>
          vec3 rd = normalize(vP - uCam);
          vec3 inv = 1.0 / (rd + vec3(1e-6)), t0 = (vec3(-1.3, -1.3, -1.0) - uCam) * inv, t1 = (vec3(1.3, 1.3, 0.0) - uCam) * inv;
          vec3 a3 = min(t0, t1), b3 = max(t0, t1);
          float ta = max(max(a3.x, max(a3.y, a3.z)), 0.0), tb = min(b3.x, min(b3.y, b3.z));
          if (tb <= ta) discard;
          float dt = (tb - ta) / float(STEPS);
          float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          vec3 cool = mix(vec3(0.84, 0.91, 1.0), vec3(0.56, 0.74, 1.0), uNight);
          vec3 rimWarm = mix(vec3(1.0, 0.98, 0.95), vec3(1.0, 0.88, 0.70), uSunGlow);
          vec3 sum = vec3(0.0);
          float tr = 1.0;
          for (int i = 0; i < STEPS; i++) {
            vec3 p = uCam + rd * (ta + (float(i) + dither) * dt);
            float u = clamp(-p.z, 0.0, 1.0), ro = length(p.xy);
            // Внешняя вуаль: широкий мягкий колокол на всю длину, гауссов спад к краю; днём едва видна
            float Rv = mix(0.10, 1.0, pow(u, 0.45));
            float xv = ro / Rv;
            float nv = tex(p.xy * 0.45 + vec2(u * 0.8 - uScroll * 0.05, uSeed * 0.3));
            float veil = uVeil * mix(uVeilDay, 1.0, uNight) * exp(-xv * xv * 2.0) * exp(-u * 1.3) * (1.0 - smoothstep(0.5 + 0.3 * nv, 1.0, u)) * (0.6 + 0.8 * nv) / (0.15 + Rv);
            // Мягкая передняя кромка и более лёгкий хвост (cfg.jellySoft)
            float head = mix(1.0, smoothstep(0.0, 0.34, u), uSoft);
            veil *= head * (1.0 - 0.45 * uSoft * smoothstep(0.25, 0.8, u));
            // Плотная часть: своя длина и ширина внутри вуали, колокол раскрывается сразу за соплом
            float ui = u / uInL;
            u = clamp(ui, 0.0, 1.0);
            float R = uInW * mix(0.06, 1.0, pow(u, uBell));
            float x = ro / R;
            if (x > 1.7 || ui > 1.0) {
              float alv = 1.0 - exp(-veil * 1.9 * dt);
              float litv = clamp(dot(normalize(vec3(p.xy, 0.12)), uSun) * 0.5 + 0.5, 0.0, 1.0);
              sum += tr * alv * mix(cool * 0.9, rimWarm * 1.1, smoothstep(0.5, 1.0, litv));
              tr *= 1.0 - alv;
              continue;
            }
            vec2 dir = p.xy / max(ro, 1e-4);
            float n = (tex(dir * 0.35 + vec2(uSeed, u * 0.5 * uNoiseScale * 0.33 - uScroll * 0.11)) + tex(p.xy * 0.5 + vec2(u * 0.6 - uScroll * 0.07, uSeed * 0.7))) * 0.5;
            n = clamp((n - 0.5) * 1.5 + 0.5, 0.0, 1.0);
            // Щупальца: целое число нитей на круг, поэтому шва нет; к концу расходятся неровно
            float phi = atan(p.y, p.x + 1e-5);
            float w1 = 0.5 + 0.5 * cos(phi * 9.0 + (n - 0.5) * 7.0 + uSeed);
            float w2 = 0.5 + 0.5 * cos(phi * 20.0 - (n - 0.5) * 9.0 + uSeed * 2.0);
            float thread = w1 * w1 * 0.8 + w2 * w2 * w2 * 0.7;
            float s = (x - 0.80) / (x > 0.80 ? 0.34 + 0.2 * uSoft : 0.30); // боковая граница мягче
            float wall = exp(-s * s) * mix(0.8, 0.30 + 1.15 * thread, smoothstep(0.05, 0.4, u) * uColorMix) * mix(0.55, 1.0, uNight);
            float inner = 0.40 * exp(-x * x * 2.2);
            // Мягкий продольный градиент: плотность плавно убывает по всей длине, хвост тает с шумом (без обреза).
            // Днём (uNight → 0) внешняя вуаль приглушена и хвост гаснет раньше (~60% длины)
            float along = exp(-u * 1.5) * (1.0 - 0.55 * u);
            float tipEnd = mix(uDayLen, 1.0, uNight);
            float tip = 1.0 - smoothstep(tipEnd * (0.35 + 0.3 * n), tipEnd, u);
            float den = (wall + inner) * along * tip * (0.45 + 1.1 * n) * 0.55 / (0.10 + R / max(uInW, 0.05)) * head + veil;
            float core = uCore * exp(-u * 15.0) * exp(-x * x * 2.0) * 5.0;
            float lit = clamp(dot(normalize(vec3(p.xy, 0.12)), uSun) * 0.5 + 0.5, 0.0, 1.0);
            vec3 hot = mix(vec3(1.0, 0.93, 0.80), vec3(1.0, 0.72, 0.38), smoothstep(0.0, 0.6, u));
            vec3 col = mix(hot, mix(cool * 0.9, rimWarm * 1.15, smoothstep(0.55, 1.0, lit)), uColorMix);
            col = mix(col, vec3(1.0, 0.95, 0.84), core / (core + den + 1e-3));
            float al = 1.0 - exp(-(den * 1.9 + core) * dt);
            sum += tr * al * col;
            tr *= 1.0 - al;
          }
          float o = clamp(uOpacity * uBrightness * 1.5, 0.0, 1.0);
          float al = (1.0 - tr) * o;
          if (al < 0.0015) discard;
          vec3 jc = sum * o * smoothstep(0.0, 0.10, al); // край тает без ступеньки
          jc /= 1.0 + 0.75 * max(jc.r, max(jc.g, jc.b)); // над облаками не выгорает в плоское белое
          gl_FragColor = vec4(jc + (dither - 0.5) / 255.0, al * 0.55);
        }
      `;
      const coreVert = `
        uniform float uCoreSize;
        varying vec2 vUv;
        #include <common>
        #include <logdepthbuf_pars_vertex>
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          mv.xy += position.xy * uCoreSize;
          gl_Position = projectionMatrix * mv;
          #include <logdepthbuf_vertex>
        }
      `;
      const coreFrag = `
        uniform float uOpacity;
        uniform float uBrightness;
        uniform float uColorMix;
        varying vec2 vUv;
        #include <common>
        #include <logdepthbuf_pars_fragment>
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r2 = dot(p, p);
          float a = (exp(-r2 * 9.0) * 0.8 + exp(-r2 * 45.0) * 0.7) * uOpacity * uBrightness * (1.0 - smoothstep(0.8, 1.0, r2));
          if (a < 0.003) discard;
          vec3 col = mix(vec3(1.0, 0.88, 0.62), vec3(0.92, 0.96, 1.0), uColorMix);
          gl_FragColor = vec4(col, a);
          #include <logdepthbuf_fragment>
        }
      `;

      const coneGeo = new THREE.BoxGeometry(2.6, 2.6, 1);
      coneGeo.translate(0, 0, -0.5);
      const coreGeo = new THREE.PlaneGeometry(2, 2);
      const makeMat = (uniforms, vertexShader, fragmentShader) =>
        new THREE.ShaderMaterial({
          uniforms,
          vertexShader,
          fragmentShader,
          transparent: true,
          depthWrite: false,
          depthTest: true,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide
        });

      this.plumeGroup = new THREE.Group();
      this.plumeGroup.frustumCulled = false;
      this.scene.add(this.plumeGroup);
      this.plumePool = [];
      this.activePlumes = [];
      this._plumeTmp = { fwd: new THREE.Vector3(), zAxis: new THREE.Vector3(0, 0, 1), q: new THREE.Quaternion() };

      for (let i = 0; i < cfg.poolSize; i++) {
        const group = new THREE.Group();
        group.visible = false;
        group.frustumCulled = false;
        const coneU = {
          uNoise: { value: this._gasNoise },
          uCam: { value: new THREE.Vector3() },
          uSun: { value: new THREE.Vector3() },
          uOpacity: { value: 0 },
          uScroll: { value: 0 },
          uSeed: { value: 0 },
          uNoiseScale: { value: cfg.noiseScale },
          uSunGlow: { value: cfg.sunGlowStrength },
          uNight: shared.uNight,
          uBrightness: shared.uBrightness,
          uColorMix: { value: 0 },
          uCore: { value: 1 },
          uBell: { value: 0.7 },
          uSoft: { value: 0 },
          uDayLen: { value: cfg.dayLengthMul },
          uInL: { value: 1 },
          uInW: { value: 1 },
          uVeil: { value: 0 },
          uVeilDay: { value: cfg.veilDayMul }
        };
        const coneMat = makeMat(coneU, coneVert, coneFrag);
        coneMat.defines = { STEPS: VACUUM_HALO_VFX_CONFIG.steps[this.touchUi ? 1 : 0] };
        coneMat.side = THREE.BackSide; // камера может оказаться внутри газа
        coneMat.blending = THREE.CustomBlending; // мягче сложения: над светлыми облаками нет белого пятна
        coneMat.blendSrc = THREE.OneFactor;
        coneMat.blendDst = THREE.OneMinusSrcAlphaFactor;
        const cone = new THREE.Mesh(coneGeo, coneMat);
        cone.renderOrder = cfg.renderOrder;
        cone.frustumCulled = false;
        const coreU = {
          uOpacity: { value: 0 },
          uBrightness: shared.uBrightness,
          uColorMix: { value: 0 },
          uCoreSize: { value: 0.001 }
        };
        const core = new THREE.Mesh(coreGeo, makeMat(coreU, coreVert, coreFrag));
        core.renderOrder = cfg.renderOrder + 1;
        core.frustumCulled = false;
        group.add(cone, core);
        this.plumeGroup.add(group);
        this.plumePool.push({
          group,
          cone,
          core,
          coneU,
          coreU,
          threat: null,
          state: 'idle',
          origin: new THREE.Vector3(),
          axis: new THREE.Vector3(0, 0, 1),
          scroll: 0,
          cutAge: 0,
          cutDur: 1,
          body: null,
          offset: new THREE.Vector3(),
          hidden: false
        });
      }
    }

    // Вызывается из цикла угроз 1 раз за кадр: привязка факела к срезу сопла летящей БР (без аллокаций)
    _anchorLiquidPlume(threat, pos, nextPos) {
      const cfg = LIQUID_PLUME_VFX_CONFIG;
      if (!this.plumePool) return;
      let p = threat.liquidPlume;
      if (!p) {
        p = this.plumePool.pop();
        if (!p) return; // пул занят — факел этой цели просто не рисуется
        p.threat = threat;
        p.state = 'active';
        p.scroll = Math.random() * 10;
        p.coneU.uSeed.value = Math.random() * 17;
        p.group.visible = true;
        threat.liquidPlume = p;
        this.activePlumes.push(p);
      }
      const fwd = this._plumeTmp.fwd.copy(nextPos).sub(pos);
      if (fwd.lengthSq() > 1e-14) {
        fwd.normalize();
        p.axis.copy(fwd);
      }
      p.origin.copy(pos).addScaledVector(p.axis, -cfg.nozzleOffsetKm[threat.modelType] * window.KM_TO_UNITS);
      p.hidden = !!(threat.radarDelayT && threat.t < threat.radarDelayT);
    }

    // Доля этого факела на высоте y; остальное рисует ближний факел из solid-plume.js
    _liquidPlumeShare(y) {
      const cfg = LIQUID_PLUME_VFX_CONFIG;
      const t = Math.min(1, Math.max(0, (y / window.KM_TO_UNITS - cfg.denseMaxAltKm) / (cfg.takeoverAltKm - cfg.denseMaxAltKm)));
      return t * t * (3 - 2 * t);
    }

    // MECO: факел мягко гаснет по simDt и летит вместе с отделившейся ступенью (body), а не остаётся позади камеры
    _beginLiquidPlumeCutoff(threat, body = null) {
      const cfg = LIQUID_PLUME_VFX_CONFIG;
      const p = threat && threat.liquidPlume;
      threat.mecoAge = 0;
      if (!p || p.state !== 'active') return;
      const altKm = p.origin.y / window.KM_TO_UNITS;
      const t = Math.min(1, Math.max(0, (altKm - cfg.denseMaxAltKm) / (cfg.vacuumFullAltKm - cfg.denseMaxAltKm)));
      p.state = 'cutoff';
      p.cutAge = 0;
      p.cutDur = cfg.mecoFadeMinSec + (cfg.mecoFadeMaxSec - cfg.mecoFadeMinSec) * t;
      p.body = body;
      if (body) {
        p.offset.copy(p.origin).sub(body.pos);
        body.worldPlume = true;
      }
      p.threat = null;
      threat.liquidPlume = null;
    }

    _releaseLiquidPlume(p) {
      if (p.threat && p.threat.liquidPlume === p) p.threat.liquidPlume = null;
      p.threat = null;
      p.state = 'idle';
      p.body = null;
      p.group.visible = false;
      p.coneU.uOpacity.value = 0;
      p.coreU.uOpacity.value = 0;
      this.plumePool.push(p);
    }

    _resetLiquidPlumes() {
      if (!this.activePlumes) return;
      for (const p of this.activePlumes) this._releaseLiquidPlume(p);
      this.activePlumes = [];
    }

    // Один раз за кадр после цикла угроз; все таймеры — по simDt
    _updateLiquidPlumes(simDt) {
      if (!this.activePlumes || !this.activePlumes.length) return;
      const cfg = LIQUID_PLUME_VFX_CONFIG;
      for (let i = this.activePlumes.length - 1; i >= 0; i--) {
        const p = this.activePlumes[i];
        // Цель исчезла (перехват/падение) без штатного MECO — тоже мягкая отсечка
        if (p.state === 'active' && (!p.threat || !p.threat.alive)) {
          if (p.threat) this._beginLiquidPlumeCutoff(p.threat);
          else p.state = 'cutoff';
        }
        if (p.state === 'cutoff') {
          if (simDt > 0) p.cutAge += simDt;
          if (p.body) {
            if (this.spentStages.boosters.includes(p.body)) p.origin.copy(p.body.pos).add(p.offset);
            else if (simDt > 0) p.origin.addScaledVector(p.body.vel, simDt);
          }
          if (p.cutAge >= p.cutDur) {
            this.activePlumes.splice(i, 1);
            this._releaseLiquidPlume(p);
            continue;
          }
        }
        if (simDt > 0) p.scroll += Math.min(simDt, 0.1) * cfg.noiseScrollSpeed;
      }
    }

    // Размер и яркость: вызывается, когда камера уже стоит на месте этого кадра
    _drawLiquidPlumes() {
      if (!this.activePlumes || !this.activePlumes.length) return;
      const cfg = LIQUID_PLUME_VFX_CONFIG;
      const K = window.KM_TO_UNITS;
      const ss = (e0, e1, x) => {
        const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
        return t * t * (3 - 2 * t);
      };
      const lerp = (a, b, t) => a + (b - a) * t;
      const night = this.haloSharedUniforms.uNight.value;

      for (const p of this.activePlumes) {
        const c = p.state === 'cutoff' ? Math.min(1, p.cutAge / Math.max(1e-3, p.cutDur)) : 0;
        const fade = 1 - c * c * (3 - 2 * c);
        const altKm = p.origin.y / K;
        const widen = ss(cfg.denseMaxAltKm, cfg.transitionEndAltKm, altKm);
        const vac = ss(cfg.transitionEndAltKm, cfg.vacuumFullAltKm, altKm);
        const hi = ss(cfg.vacuumFullAltKm, cfg.highAltKm, altKm);
        const lenKm = lerp(lerp(lerp(cfg.lengthDenseKm, cfg.lengthTransitionKm, widen), cfg.lengthVacuumKm, vac), cfg.lengthHighKm, hi);
        const radKm = lerp(lerp(lerp(cfg.radiusDenseKm, cfg.radiusTransitionKm, widen), cfg.radiusVacuumKm, vac), cfg.radiusHighKm, hi);

        p.group.position.copy(p.origin);
        p.group.quaternion.setFromUnitVectors(this._plumeTmp.zAxis, p.axis);

        // Мировой масштаб: длина и радиус только в км по KM_TO_UNITS, без поправки на дистанцию камеры
        const len = lenKm * K;
        // Тонкая линия траектории не торчит из короткого конуса: её конец прячется внутри веера (в _updateTrailLine)
        // Линия следа выходит из хвоста ядра (где оно уже тает к нулю), а не из его плотной середины
        const inLen = lerp(lerp(cfg.innerLenFrac[0], cfg.innerLenFrac[1], vac), cfg.innerLenFrac[2], hi);
        p.hideLen = altKm > cfg.denseMaxAltKm ? len * Math.max(cfg.trailHideMul, inLen * 0.95) * fade * widen : 0;
        const aspect = radKm / lenKm;
        const thin = p.state === 'cutoff' ? 0.45 + 0.55 * fade : 1; // истончение конуса при отсечке
        p.cone.scale.set(len * aspect * thin, len * aspect * thin, len * (0.8 + 0.2 * fade));
        p.group.updateMatrixWorld(true);
        const inv = this._haloTmp.inv.copy(p.cone.matrixWorld).invert();
        p.coneU.uCam.value.copy(this.camera.position).applyMatrix4(inv);
        p.coneU.uSun.value.copy(this.haloSunDirUniform.value).applyQuaternion(this._plumeTmp.q.copy(p.group.quaternion).invert());

        const baseOpacity =
          vac > 0
            ? lerp(lerp(cfg.denseOpacity, cfg.transitionOpacity, widen), lerp(cfg.vacuumDayOpacity, cfg.vacuumNightOpacity, night), vac)
            : lerp(cfg.denseOpacity, cfg.transitionOpacity, widen);
        const nearMul = this._liquidPlumeShare(p.origin.y);
        const vis = p.hidden ? 0 : 1;

        const u = p.coneU;
        const dk = Math.min(1, Math.max(0, (this.camera.position.distanceTo(p.origin) / K - 0.6) / 6));
        u.uOpacity.value = baseOpacity * fade * nearMul * vis * (0.2 + 0.8 * dk * dk * (3 - 2 * dk));
        u.uScroll.value = p.scroll;
        u.uColorMix.value = Math.min(1, widen * 0.6 + vac * 0.4);
        u.uSoft.value = this.powerRunning && this._power && this._power.cfg.jellySoft ? 1 : 0;
        u.uBell.value = lerp(0.8, 0.32, Math.max(widen * 0.6, vac)); // колокол раскрывается сразу за соплом
        // Ниже 22 км — как раньше (одна плотная часть на весь меш); выше — ядро внутри широкой вуали
        const inL = lerp(lerp(cfg.innerLenFrac[0], cfg.innerLenFrac[1], vac), cfg.innerLenFrac[2], hi);
        const inW = lerp(lerp(cfg.innerWidthFrac[0], cfg.innerWidthFrac[1], vac), cfg.innerWidthFrac[2], hi);
        u.uInL.value = lerp(1, inL, widen);
        u.uInW.value = lerp(1, inW, widen);
        u.uVeil.value = cfg.veilStrength * widen;
        u.uCore.value = fade * fade; // яркое ядро гаснет быстрее оболочки — без «огненного шара»

        p.coreU.uCoreSize.value = cfg.coreRadiusKm * K; // точка сопла тоже в мировом масштабе
        p.coreU.uOpacity.value = fade * fade * nearMul * vis * (0.75 + 0.25 * night);
        p.coreU.uColorMix.value = u.uColorMix.value;
      }
    }

    // Прозрачность шлейфа БР: тоньше с высотой, после MECO — плавное рассеивание по simDt (точки не удаляются)
    _updateBallisticTrailOpacity(threat, altKm, simDt) {
      const cfg = LIQUID_PLUME_VFX_CONFIG;
      if (!threat.line || !threat.line.material) return;
      const t = Math.min(1, Math.max(0, (altKm - cfg.trailFadeAltStartKm) / (cfg.trailFadeAltEndKm - cfg.trailFadeAltStartKm)));
      const s = t * t * (3 - 2 * t);
      let op = cfg.trailOpacityLow + (cfg.trailOpacityHigh - cfg.trailOpacityLow) * s;
      if (threat.stageSeparated) {
        if (threat.mecoAge === undefined) threat.mecoAge = cfg.trailMecoFadeSec; // сценарный старт после разделения
        else if (simDt > 0) threat.mecoAge += simDt;
        const m = Math.min(1, threat.mecoAge / cfg.trailMecoFadeSec);
        op += (Math.min(op, cfg.trailOpacityPostMeco) - op) * (m * m * (3 - 2 * m));
      }
      threat.line.material.opacity = op;
    }

    // Рваный клуб дыма для столбов от удара о землю (картинка строится один раз)
    _smokeTex() {
      if (this._smokeMap) return this._smokeMap;
      const S = 128, c = document.createElement('canvas');
      c.width = c.height = S;
      const g = c.getContext('2d');
      let seed = 977;
      const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < 90; i++) {
        const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * S * 0.34, r = S * (0.05 + 0.11 * rnd()) * (1 - d / S);
        const x = S / 2 + Math.cos(a) * d, y = S / 2 + Math.sin(a) * d, light = 150 + Math.round(105 * Math.min(1, Math.max(0, 0.5 - (y - S / 2) / S + 0.4 * (rnd() - 0.5))));
        const k = g.createRadialGradient(x, y, 0, x, y, r);
        k.addColorStop(0, `rgba(${light},${light},${light},0.75)`);
        k.addColorStop(0.65, `rgba(${light},${light},${light},0.45)`);
        k.addColorStop(1, `rgba(${light},${light},${light},0)`);
        g.fillStyle = k;
        g.fillRect(x - r, y - r, r * 2, r * 2);
      }
      return (this._smokeMap = new THREE.CanvasTexture(c));
    }

    _spawnParticle(pos, vel, colorHex, startScale, endScale, life, additive = true, startOpacity = 0.9, map = null) {
      const mat = new THREE.SpriteMaterial({
        map: map || this.glowTex,
        color: colorHex,
        rotation: map ? Math.random() * 6.283 : 0,
        transparent: true,
        opacity: startOpacity,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        depthWrite: false
      });
      const sprite = new THREE.Sprite(mat);
      sprite.position.copy(pos);
      sprite.scale.setScalar(startScale);
      sprite.renderOrder = additive ? 24 : 21;
      this.simGroup.add(sprite);
      this.particles.push({
        sprite,
        vel: vel.clone(),
        startScale,
        endScale,
        life,
        maxLife: life,
        startOpacity,
        drag: additive ? 0.92 : 0.95
      });
    }

    // Реалистичная объёмная вспышка старта, выхлоп и клубы дыма у пускового контейнера (масштаб 1:10 под реальные дула)
    // unit — 3D-модель ПУ: по её габариту стелется и обволакивает стартовое облако
    _spawnLaunchFX(origin, dir, solidKind = null, unit = null, block = null) {
      // «Хец» выходит из ствола на своём факеле: отдельный огненный шар у дула ему не нужен
      if (solidKind === 'arrow2' || solidKind === 'arrow3') return this.solidPlume.launch(solidKind, origin, dir, unit, block);
      // Вспышка у среза контейнера, по размеру настоящей установки
      const own = solidKind === 'tamir' || solidKind === 'stunner';
      const k = own ? 0.028 : 0.12;
      const base = origin;
      if (own) origin = origin.clone().addScaledVector(dir, 0.0005);
      // 1. Яркое бело-горячее ядро вспышки (быстро вспыхивает и гаснет)
      this._spawnParticle(origin, dir.clone().multiplyScalar(0.015 * k), 0xffffff, 0.015 * k, 0.075 * k, 0.28, true, 1.0);
      this._spawnParticle(origin, dir.clone().multiplyScalar(0.025 * k), 0xffae42, 0.02 * k, 0.11 * k, 0.42, true, 0.95);

      // 2. Реактивный выхлоп и искры вниз/назад и вдоль оси пуска
      for (let i = 0; i < 10; i++) {
        const spread = new THREE.Vector3(
          (Math.random() - 0.5) * 0.045 * k,
          (Math.random() - 0.2) * 0.045 * k,
          (Math.random() - 0.5) * 0.045 * k
        );
        const v = dir.clone().multiplyScalar((0.02 + Math.random() * 0.05) * k).add(spread);
        this._spawnParticle(
          origin,
          v,
          i % 2 === 0 ? 0xfff3b0 : 0xff7b00,
          (0.008 + Math.random() * 0.008) * k,
          0.025 * k,
          0.35 + Math.random() * 0.3,
          true,
          0.9
        );
      }

      // 3. Дым старта: вал по земле, облако вокруг установки, пыль и подсветка — пул в solid-plume.js
      // (LAUNCH_PLUME_VFX_CONFIG); у твердотопливных там же и долгий дымный след
      this.solidPlume.launch(solidKind || 'pad', base, dir, unit, block);
    }

    // Мощный старт баллистической ракеты «Шахаб-3» / «Гадр»: столб огня + клубы песчано-серого дыма в реальном масштабе
    _spawnBallisticLaunchFX(origin, unit = null) {
      const k = 0.14;
      this._spawnParticle(origin, new THREE.Vector3(0, 0.02 * k, 0), 0xffffff, 0.04 * k, 0.22 * k, 0.65, true, 1.0);
      this._spawnParticle(origin, new THREE.Vector3(0, 0.03 * k, 0), 0xffae34, 0.06 * k, 0.34 * k, 1.05, true, 0.92);

      // Яркие искры и огненный выхлоп у стартового стола
      for (let i = 0; i < 14; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = (0.03 + Math.random() * 0.07) * k;
        const v = new THREE.Vector3(Math.cos(ang) * spd, (0.015 + Math.random() * 0.04) * k, Math.sin(ang) * spd);
        this._spawnParticle(
          origin,
          v,
          i % 2 === 0 ? 0xfff3b0 : 0xff7b00,
          (0.016 + Math.random() * 0.014) * k,
          0.055 * k,
          0.55 + Math.random() * 0.45,
          true,
          0.92
        );
      }

      // Большое облако выхлопа, пара и пыли вокруг тягача
      this.solidPlume.launch('ballistic', origin, new THREE.Vector3(0, 1, 0), unit);
    }

    // Реалистичная вспышка перехвата в небе: вблизи компактна и соразмерна самим 3D-ракетам,
    // а из космоса/издалека остаётся чётко видимой вспышкой!
    // impulse — направление суммарного импульса двух тел (для гало перехвата Типа C), если известно
    _spawnExplosionFX(pos, colorHex, isMiss, modelType = 'rocket', impulse = null, threat = null, ic = null) {
      // Перехват звучит после прихода ударной волны (intercept-audio.js); удар о землю — как раньше
      if (this.plumeAudio) { // взорвавшиеся цель и перехватчик перестают реветь с приходом хлопка
        if (threat) this.plumeAudio.kill(threat, pos.x, pos.y, pos.z);
        if (ic) this.plumeAudio.kill(ic, pos.x, pos.y, pos.z);
      }
      // «Град» в обычной игре: свой эффект у самой земли и свой звук
      if (isMiss && modelType === 'rocket' && this._simFxOn() && this.groundImpact) {
        const gy = (this.showTerrain3D ? this.getTerrainY(pos.x, pos.z) : 0) + 0.0017; // плитки карты лежат на 6–7 м выше рельефа
        if (this.soundEnabled && this._ensureRocketAudio()) this.groundImpact.prepare(this.audioCtx);
        const distM = (this.camera.position.distanceTo(pos) / window.KM_TO_UNITS) * 1000;
        const step = 0.0022; // ~9 м: уклон земли под следом гари
        const h = (x, z) => (this.showTerrain3D ? this.getTerrainY(x, z) : 0);
        this.groundImpact.spawn(pos.x, gy, pos.z, distM,
          threat ? threat.target.x - threat.origin.x : 0, threat ? threat.target.z - threat.origin.z : 0,
          (h(pos.x + step, pos.z) - h(pos.x - step, pos.z)) / (2 * step), (h(pos.x, pos.z + step) - h(pos.x, pos.z - step)) / (2 * step), this.camera);
        if (this.gradExplosion) this.gradExplosion.spawn(pos.x, gy, pos.z,
          threat ? threat.target.x - threat.origin.x : 0, threat ? threat.target.z - threat.origin.z : 0,
          (h(pos.x + step, pos.z) - h(pos.x - step, pos.z)) / (2 * step), (h(pos.x, pos.z + step) - h(pos.x, pos.z - step)) / (2 * step), h);
        return;
      }
      // удар о землю слышен, только когда звук долетит до камеры (как и перехват), а не в момент падения
      if (isMiss) {
        const uavSound = modelType === 'uav' && this._simFxOn() && this.uavImpactAudio;
        if (uavSound) {
          if (!window.UAV_IMPACT_AUDIO_CONFIG.engineHold) this._uavEngineCut = Math.max(this._uavEngineCut, this._uavBuzz(this.camera.position.distanceTo(pos)));
          if (this.soundEnabled) uavSound.emit(pos.x, pos.y, pos.z, (this.camera.position.distanceTo(pos) / window.KM_TO_UNITS) * 1000);
        } else if ((modelType === 'ghadr' || modelType === 'ballistic') && this._simFxOn() && this.ballisticImpactAudio) {
          if (this.soundEnabled) this.ballisticImpactAudio.emit(pos.x, pos.y, pos.z, (this.camera.position.distanceTo(pos) / window.KM_TO_UNITS) * 1000);
        } else if (modelType === 'cruise' && this._simFxOn() && this.cruiseImpactAudio) {
          if (this.soundEnabled) this.cruiseImpactAudio.emit(pos.x, pos.y, pos.z, (this.camera.position.distanceTo(pos) / window.KM_TO_UNITS) * 1000);
        } else if (this.soundEnabled) (this.pendingBooms || (this.pendingBooms = [])).push({ pos: pos.clone(), age: 0 });
        // БПЛА и крылатая ракета в обычной игре: объёмный взрыв вместо общей вспышки
        const blast = modelType === 'uav' ? this.uavExplosion : modelType === 'cruise' ? this.cruiseExplosion : modelType === 'ghadr' ? this.ghadrExplosion : modelType === 'ballistic' ? this.ballisticExplosion : null;
        if (blast && this._simFxOn()) {
          const h = (x, z) => (this.showTerrain3D ? this.getTerrainY(x, z) : 0), step = 0.0022;
          blast.spawn(pos.x, h(pos.x, pos.z) + 0.0017, pos.z,
            threat ? threat.target.x - threat.origin.x : 0, threat ? threat.target.z - threat.origin.z : 0,
            (h(pos.x + step, pos.z) - h(pos.x - step, pos.z)) / (2 * step), (h(pos.x, pos.z + step) - h(pos.x, pos.z - step)) / (2 * step), h);
          return;
        }
      }
      else if (this.soundEnabled && this._ensureRocketAudio()) {
        const sys = ic && ic.system ? ic.system.typeId || ic.system.id : '';
        const cls = sys === 'davids-sling' || sys === 'arrow-2' || sys === 'arrow-3' ? sys : 'iron-dome';
        // крупная цель взрывается мощнее
        const big = this.powerRunning || !threat ? 1 : threat.modelType === 'ballistic' || threat.modelType === 'ghadr' ? 2.5 : threat.modelType === 'cruise' ? 1.4 : 1;
        this.interceptAudio.emit(pos.x, pos.y, pos.z, pos.y / window.KM_TO_UNITS, cls, this.trailerRunning ? 0.38 : big);
      }
      // Перехват рисует ровно один эффект: атмосферный (ниже exoAltKm) или гало Типа C. Дальше — Тип C и удары о землю
      const sysId = ic && ic.system ? ic.system.typeId || ic.system.id : '';
      const gameHalo = !isMiss && this._useGameHalo(sysId, pos.y / window.KM_TO_UNITS);
      if (!isMiss && !gameHalo) {
        const cls = this._atmoInterceptClass(ic ? ic.system.typeId || ic.system.id : '', pos.y / window.KM_TO_UNITS);
        if (cls) {
          this._spawnAtmoIntercept(pos, cls, modelType, impulse, threat, ic);
          if (modelType === 'stage' && this.atmoActive.length) { // взрывчатки в ступени нет: облачко только от самого перехватчика
            const q = this.atmoActive[this.atmoActive.length - 1].q;
            q.r0 *= 0.62; q.r1 *= 0.62; q.rb *= 0.62; q.life *= 0.7;
          }
          return;
        }
      }
      // Тип C: выше 28 км — газовое гало перехвата; плотный дым и оранжевый шар гаснут с высотой и к 80 км исчезают
      const exo = EXO_INTERCEPT_HALO_CONFIG;
      const altKm = pos.y / window.KM_TO_UNITS;
      const fx = Math.min(1, Math.max(0, (altKm - exo.oldFxFadeKm[0]) / (exo.oldFxFadeKm[1] - exo.oldFxFadeKm[0])));
      const keep = 1 - fx * fx * (3 - 2 * fx); // 1 ниже 28 км — эффект как раньше
      if (!isMiss) this._spawnExoInterceptHalo(pos, impulse, sysId, ic, threat);
      const camDist = this.camera ? this.camera.position.distanceTo(pos) : 10;
      const caliber =
        modelType === 'ballistic' || modelType === 'ghadr'
          ? 1.45
          : modelType === 'cruise'
            ? 1.1
            : 0.78;
      // Вблизи (смотровая точка / слежение) — компактный реальный масштаб (~0.018..0.04),
      // при удалении в космос — плавно сохраняет видимость вспышки!
      const inGame = this._simFxOn();
      const distScale = Math.min(inGame ? 0.3 : 1.6, 0.018 + Math.max(0, camDist - 0.06) * 0.012);
      const s = distScale * caliber * (isMiss ? 0.85 : 1.0);
      const spreadVel = Math.max(0.012, s * 0.55);

      // У «Хец-3» вспышку рисует само гало (coreFlash): старый спрайт-вспышка не дублирует его
      const vacHit = !isMiss && keep < 0.02 && ic && ic.system && (ic.system.typeId || ic.system.id) === 'arrow-3';
      const farK = Math.min(1, Math.max(0, (camDist / window.KM_TO_UNITS - 40) / 260));
      const flashA = inGame && !isMiss ? 1 - farK * farK * (3 - 2 * farK) : 1;
      if (!vacHit && !gameHalo && flashA > 0.02) this._spawnParticle(pos, new THREE.Vector3(), 0xffffff, 0.06 * s, 0.36 * s, inGame && !isMiss ? 0.1 : 0.3, true, flashA);
      if (!isMiss || keep < 0.02) return; // экзоатмосфера: только белая вспышка и гало перехвата, без старого дыма под ним
      // Обычная игра: огонь удара о землю — оранжевый, а не цвета значка угрозы
      const fire = inGame ? 0xffb257 : colorHex;
      this._spawnParticle(pos, new THREE.Vector3(), isMiss && !inGame ? 0xff4444 : 0xff9f1c, 0.1 * s, 0.68 * s, 0.55, true, 0.9 * keep);
      this._spawnParticle(pos, new THREE.Vector3(), fire, 0.08 * s, 0.85 * s, 0.7, true, 0.6 * keep);
      if (inGame && isMiss) { // столб дыма и пыли высотой 200–400 м, висит около полуминуты и тает
        const big = modelType === 'ballistic' || modelType === 'ghadr' ? 2 : modelType === 'cruise' ? 1.4 : 1;
        const puffMap = this._smokeTex();
        for (let i = 0; i < 26; i++) {
          const up = (i % 13) / 12; // два слоя, чтобы столб был плотным
          const side = 0.04 + 0.16 * up; // кверху столб расползается
          const vel = new THREE.Vector3((Math.random() - 0.5) * side * big, (0.02 + 0.22 * up) * big, (Math.random() - 0.5) * side * big);
          this._spawnParticle(pos, vel, up < 0.45 ? 0x45423f : 0x8d8883, 0.018 * big, (0.05 + 0.045 * up + 0.02 * Math.random()) * big,
            20 + 14 * up + 6 * Math.random(), false, 0.95, puffMap);
        }
      }

      for (let i = 0; i < Math.round(12 * keep); i++) {
        const vel = new THREE.Vector3(
          (Math.random() - 0.5) * spreadVel,
          (Math.random() - 0.5) * spreadVel,
          (Math.random() - 0.5) * spreadVel
        );
        this._spawnParticle(pos, vel, i % 2 === 0 ? 0xffd166 : fire, 0.03 * s, 0.11 * s, 0.55 + Math.random() * 0.4, true, 0.85);
      }
      for (let i = 0; i < 6; i++) {
        const vel = new THREE.Vector3(
          (Math.random() - 0.5) * spreadVel * 0.35,
          spreadVel * (0.1 + Math.random() * 0.2),
          (Math.random() - 0.5) * spreadVel * 0.35
        );
        this._spawnParticle(pos, vel, 0xcbd5e1, 0.09 * s, 0.42 * s, 1.3 + Math.random() * 0.6, false, 0.36 * keep * keep);
      }
    }

    _buildMapLayers() {
      // Тёмная подложка океана под тайлами (renderOrder = 0, без конфликта буфера глубины)
      const oceanGeo = new THREE.PlaneGeometry(14000, 14000);
      oceanGeo.rotateX(-Math.PI / 2);
      const oceanMat = new THREE.MeshBasicMaterial({
        color: 0x05101d,
        transparent: true,
        depthWrite: false,
        depthTest: false
      });
      setupTileShader(oceanMat, null, 0, null, true);
      const ocean = new THREE.Mesh(oceanGeo, oceanMat);
      ocean.position.y = 0;
      ocean.renderOrder = -9.55; // после лимба, до неба и тайлов
      this.scene.add(ocean);

      this.baseGroup4 = new THREE.Group();
      this.baseGroup5 = new THREE.Group();
      this.labelGroup5 = new THREE.Group();
      this.midBaseGroup = new THREE.Group();
      this.dynamicBaseGroup = new THREE.Group();
      this.israelPinnedGroup = new THREE.Group(); // Постоянный закреплённый слой Zoom 12 на ВЕСЬ Израиль (никогда не выгружается!)
      this.detailBaseGroup = new THREE.Group();
      this.dynamicLabelGroup = new THREE.Group();
      this.scene.add(
        this.baseGroup4,
        this.baseGroup5,
        this.midBaseGroup,
        this.dynamicBaseGroup,
        this.israelPinnedGroup,
        this.detailBaseGroup,
        this.labelGroup5,
        this.dynamicLabelGroup
      );

      this.midTiles = new Map();
      this.dynamicTiles = new Map(); // key: "style:z:tx:ty" -> { baseMesh, labelMesh, z }
      this.israelPinnedKeys = new Set(); // Закреплённые тайлы Zoom 12 по всему Израилю
      this.israelPinnedLoaded = new Set(); // Уже прогруженные закреплённые тайлы (чтобы экран под камерой не ждал фоновой очереди!)
      this.detailTiles = new Map(); // Ультра-ближние тайлы Zoom 13..17 поверх Zoom 12
      this.edgeAlphaMaps = {};
      this.lastMidKey = '';
      this.lastDynamicKey = '';
      this.lastDetailKey = '';
      this.lastTileCheck = 0;

      this._buildTerrainDepthMask();
      this._loadMapTiles();
    }

    // Невидимый буфер глубины 3D-рельефа (transparent: true + colorWrite: false + depthWrite: true, renderOrder: -6.5):
    // Благодаря transparent: true Three.js рисует его СТРОГО ПОСЛЕ всех слоёв карты (-9..-7) и ПЕРЕД границами (-3/-2)!
    // Результат: 0 артефактов на тайлах карты и 100% перекрытие любых границ за ближними и дальними горами!
    _buildTerrainDepthMask() {
      const tl = window.latLonToXZ(38.0, 29.0);
      const br = window.latLonToXZ(26.0, 56.0);
      const width = Math.abs(br.x - tl.x);
      const height = Math.abs(br.z - tl.z);
      const cx = (tl.x + br.x) * 0.5;
      const cz = (tl.z + br.z) * 0.5;

      // Почти все ячейки стоят там, где есть горы (шаг 2,5–3,5 км). При равной сетке по 10 км маска в долинах
      // поднималась выше земли и закрывала границы
      const NX = 140, NZ = 260;
      const geo = new THREE.PlaneGeometry(width, height, NX, NZ);
      geo.rotateX(-Math.PI / 2);
      const pos = geo.attributes.position;
      const a = window.latLonToXZ(35.4, 33.0), b = window.latLonToXZ(27.4, 36.9);
      const axis = (n, lo, hi, a0, a1) => (i) => {
        if (i <= 4) return lo + (a0 - lo) * i / 4;
        if (i >= n - 4) return a1 + (hi - a1) * (i - n + 4) / 4;
        return a0 + (a1 - a0) * (i - 4) / (n - 8);
      };
      const ax = axis(NX, -width / 2, width / 2, a.x - cx, b.x - cx);
      const az = axis(NZ, -height / 2, height / 2, a.z - cz, b.z - cz);
      for (let i = 0; i < pos.count; i++) {
        pos.setX(i, ax(i % (NX + 1)));
        pos.setZ(i, az(Math.floor(i / (NX + 1))));
        const wx = cx + pos.getX(i);
        const wz = cz + pos.getZ(i);
        const ll = window.xzToLatLon(wx, wz);
        const h = this.getTerrainHeightKm(ll.lat, ll.lon) * window.KM_TO_UNITS * 1.45;
        // Слегка (-0.018) ниже 3D-тайлов: защищает границы за дальними горами, не мешая самим 3D-горам!
        pos.setY(i, h - 0.018);
      }
      pos.needsUpdate = true;
      geo.computeBoundingSphere();

      const mat = new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0.001,
        colorWrite: false,
        depthWrite: true,
        depthTest: true
      });
      // Огромные треугольники у горизонта отсекаются плоскостью камеры с погрешностью и писали в буфер «нулевую» глубину
      // по одной строке пикселей: дым за ней не рисовался, и его резала светлая линия. Настоящий рельеф маски ближе 40 м не бывает
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uHazeAgl = HAZE_UNIFORMS.uHazeAgl;
        sh.fragmentShader = 'uniform float uHazeAgl;\n' + sh.fragmentShader;
        sh.fragmentShader = sh.fragmentShader.replace('#include <logdepthbuf_fragment>',
          'if (1.0 / gl_FragCoord.w < max(0.01, 0.15 * uHazeAgl)) discard;\n#include <logdepthbuf_fragment>');
      };
      mat.customProgramCacheKey = () => 'terrainDepthNearCut';
      this.terrainDepthMesh = new THREE.Mesh(geo, mat);
      this.terrainDepthMesh.position.set(cx, 0, cz);
      this.terrainDepthMesh.renderOrder = -6.5;
      this.terrainDepthMesh.visible = !!this.showTerrain3D;
      this.scene.add(this.terrainDepthMesh);
    }

    _clearGroup(group) {
      while (group.children.length > 0) {
        const obj = group.children.pop();
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          // КРИТИЧНО: не уничтожаем текстуры из LRU-кэша tileTexCache (иначе при повторном зуме будут чёрные тайлы!)
          if (obj.material.map && !(obj.material.userData && obj.material.userData.cached)) {
            obj.material.map.dispose();
          }
          obj.material.dispose();
        }
      }
    }

    // Непрерывная градиентная alpha-маска для плавного растворения внешних краёв тайлов (0 квадратных стыков!)
    _getEdgeAlphaMap(dx, dy, radius) {
      const ex = dx === -radius ? -1 : dx === radius ? 1 : 0;
      const ey = dy === -radius ? -1 : dy === radius ? 1 : 0;
      if (ex === 0 && ey === 0) return null;

      const key = `${ex},${ey}`;
      if (this.edgeAlphaMaps[key]) return this.edgeAlphaMaps[key];

      const size = 64;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      const img = ctx.createImageData(size, size);

      for (let py = 0; py < size; py++) {
        const v = py / (size - 1); // 0 = север (top), 1 = юг (bottom)
        for (let px = 0; px < size; px++) {
          const u = px / (size - 1); // 0 = запад (left), 1 = восток (right)
          let ax = 1;
          let ay = 1;
          if (ex === -1) ax = 0.5 * (1 - Math.cos(Math.PI * u));
          else if (ex === 1) ax = 0.5 * (1 - Math.cos(Math.PI * (1 - u)));
          if (ey === -1) ay = 0.5 * (1 - Math.cos(Math.PI * v));
          else if (ey === 1) ay = 0.5 * (1 - Math.cos(Math.PI * (1 - v)));

          const a = Math.round(Math.max(0, Math.min(1, ax * ay)) * 255);
          const idx = (py * size + px) * 4;
          img.data[idx] = a;
          img.data[idx + 1] = a;
          img.data[idx + 2] = a;
          img.data[idx + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      const tex = new THREE.CanvasTexture(canvas);
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      this.edgeAlphaMaps[key] = tex;
      return tex;
    }

    // Приоритетная очередь загрузки тайлов (макс. 14 параллельных потоков на 2 зеркала ArcGIS + авто-отмена устаревших задач!)
    _enqueueTileLoad(task) {
      this._tileQueue.push(task);
      this._pumpTileQueue();
    }

    _pumpTileQueue() {
      if (!this._tileQueue || !this._tileQueue.length) return;
      while (this._tileInFlight < this._maxTileConcurrent && this._tileQueue.length > 0) {
        // Выбираем задачу с наивысшим приоритетом (наименьшее число priority) и отбрасываем уже неактуальные
        let bestIdx = -1;
        let bestPrio = Infinity;
        for (let i = this._tileQueue.length - 1; i >= 0; i--) {
          const item = this._tileQueue[i];
          if (item.isStillNeeded && !item.isStillNeeded()) {
            if (item.onCancel) item.onCancel();
            this._tileQueue.splice(i, 1);
            // Удаление элемента левее уже найденного лучшего сдвигает его индекс на 1 (иначе берётся не тот тайл или undefined)
            if (bestIdx > i) bestIdx--;
            continue;
          }
          if (item.priority < bestPrio) {
            bestPrio = item.priority;
            bestIdx = i;
          }
        }
        if (bestIdx === -1) break;
        const job = this._tileQueue.splice(bestIdx, 1)[0];
        this._tileInFlight++;
        const finish = () => {
          this._tileInFlight = Math.max(0, this._tileInFlight - 1);
          this._pumpTileQueue();
        };
        this.textureLoader.load(
          job.url,
          (tex) => {
            try {
              job.onLoad(tex);
            } finally {
              finish();
            }
          },
          undefined,
          () => {
            try {
              if (job.onError) job.onError();
            } finally {
              finish();
            }
          }
        );
      }
    }

    // Доля пикселей «тёмного моря» EOX в тайле (по уменьшенной копии 16×16)
    _isSeaOnlyTile(img) {
      try {
        if (!this._seaProbeCanvas) {
          this._seaProbeCanvas = document.createElement('canvas');
          this._seaProbeCanvas.width = 16;
          this._seaProbeCanvas.height = 16;
          this._seaProbeCtx = this._seaProbeCanvas.getContext('2d', { willReadFrequently: true });
        }
        const pctx = this._seaProbeCtx;
        pctx.clearRect(0, 0, 16, 16);
        pctx.drawImage(img, 0, 0, 16, 16);
        const d = pctx.getImageData(0, 0, 16, 16).data;
        let sea = 0;
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i], g = d[i + 1], b = d[i + 2];
          const mx = Math.max(r, g, b);
          if (mx < 16 || (mx < 40 && b >= r - 3)) sea++;
        }
        return sea >= 256 * 0.95;
      } catch (_) {
        return false;
      }
    }

    _addTileMesh(url, z, tx, ty, renderOrder, transparent = false, opacity = 1, targetGroup = null, alphaMap = null, priority = 2) {
      const b = window.tileToLatLonBounds(z, tx, ty);
      const tl = window.latLonToXZ(b.latTop, b.lonLeft);
      const br = window.latLonToXZ(b.latBottom, b.lonRight);

      const width = Math.abs(br.x - tl.x);
      const height = Math.abs(br.z - tl.z);
      const cx = (tl.x + br.x) * 0.5;
      const cz = (tl.z + br.z) * 0.5;

      // Оптимизированная сетка 3D-рельефа: < 4 мс на весь слой (0 лагов и фризов, при этом идеально гладкие горы!)
      const use3D = !!this.showTerrain3D && z >= 8;
      const isDynamicLayer = !transparent && renderOrder > -8 && renderOrder < -6;
      const isDetailLayer = !transparent && renderOrder > -7.5 && renderOrder < -6.8;
      const isPinnedLayer = !transparent && renderOrder > -7.72 && renderOrder < -7.55;
      const isMidLayer = !transparent && renderOrder > -8.9 && renderOrder <= -8;
      const segs = use3D ? (isDetailLayer ? 14 : isPinnedLayer ? 12 : isDynamicLayer ? 14 : isMidLayer ? 10 : 14) : 1;
      // Сетка рельефа строится, когда картинка уже есть, и по очереди (_runTileJobs): сотня сеток сразу давала рывок
      const buildGeo = () => {
      const geo = new THREE.PlaneGeometry(width, height, segs, segs);
      geo.rotateX(-Math.PI / 2);

      // Строгое разделение слоёв по высоте в логарифмическом буфере глубины:
      // mid (-0.008) < dynamic (0.0) < israelPinned (+0.0004) < detail (+0.0016) → 0 Z-файтинга и 0 просвечивания!
      const yBias = !use3D
        ? isDetailLayer ? 0.0012 : isPinnedLayer ? 0.0004 : 0
        : z <= 4
          ? -0.045
          : z === 6 && !transparent
            ? -0.024
            : isMidLayer
              ? -0.008
              : isDetailLayer
                ? 0.0016
                : isPinnedLayer
                  ? 0.0004
                  : isDynamicLayer
                    ? 0
                    : 0.006;

      if (use3D) {
        const pos = geo.attributes.position;
        const count = pos.count;
        const colors = !transparent ? new Float32Array(count * 3) : null;
        const eps = Math.max(0.08, width / (segs * 1.5));
        for (let i = 0; i < count; i++) {
          const wx = cx + pos.getX(i);
          const wz = cz + pos.getZ(i);
          const h = this.getTerrainY(wx, wz);
          pos.setY(i, h + yBias);
          if (colors) {
            let shade = 1.0;
            if (h > 0.004) {
              // Быстрая 2-точечная нормаль (в 2× меньше вызовов getTerrainY, 0 фризов!)
              const hE = this.getTerrainY(wx + eps, wz);
              const hS = this.getTerrainY(wx, wz + eps);
              const dx = (hE - h) / eps;
              const dz = (hS - h) / eps;
              const invLen = 1 / Math.sqrt(dx * dx * 9 + 1 + dz * dz * 9);
              const nx = -dx * 3 * invLen;
              const ny = invLen;
              const nz = -dz * 3 * invLen;
              const ndotl = nx * SUN_DIRECTION.x + ny * SUN_DIRECTION.y + nz * SUN_DIRECTION.z;
              shade = Math.max(0.66, Math.min(1.18, 0.65 + ndotl * 0.60));
            }
            colors[i * 3] = shade;
            colors[i * 3 + 1] = shade;
            colors[i * 3 + 2] = shade;
          }
        }
        pos.needsUpdate = true;
        if (colors) {
          geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        }
        geo.computeBoundingSphere();
      }
      return geo;
      };

      // КРИТИЧНО: КАЖДЫЙ 3D-тайл гор (mid, dynamic, detail) — 100% твёрдый рельеф с depthTest + depthWrite (без прозрачных краёв и просветов гор сквозь горы!)
      const is3DRelief = use3D && !transparent && renderOrder > -8.9 && renderOrder < -6;
      const mat = new THREE.MeshBasicMaterial({
        color: transparent ? 0xffffff : 0x0b1626,
        vertexColors: use3D && !transparent,
        transparent: true,
        opacity: is3DRelief ? opacity : 0,
        alphaMap: is3DRelief ? null : (alphaMap || null),
        depthWrite: is3DRelief,
        depthTest: is3DRelief
      });
      mat.userData = { targetOpacity: opacity, loaded: false, failed: false, is3DRelief, createdAt: performance.now() };
      if (!transparent) {
        const pullRank = !is3DRelief ? 0 : isDetailLayer ? 0 : isPinnedLayer ? -1 : isDynamicLayer ? -2 : -3;
        const seaMode = !url.includes('eox') ? null : z >= 11 ? 'cut' : 'tint';
        setupTileShader(mat, seaMode, pullRank, seaMode ? { z, x: tx, y: ty } : null, !use3D);
      }

      const mesh = new THREE.Mesh(is3DRelief ? new THREE.BufferGeometry() : buildGeo(), mat);
      mesh.position.set(cx, 0, cz);
      mesh.renderOrder = renderOrder;
      if (!transparent) mesh.userData.tile = { z, x: tx, y: ty };
      const show = (tex) => {
        if (mesh.geometry.attributes.position === undefined) mesh.geometry = buildGeo();
        mat.map = tex;
        mat.color.setHex(0xffffff);
        // Плавное проявление (≈0,3 с) поверх старого уровня вместо резкой подмены: нет вспышек при зуме
        mat.opacity = 0;
        mesh.visible = true;
        mat.userData = { targetOpacity: opacity, loaded: true, cached: true, failed: false, is3DRelief, createdAt: mat.userData.createdAt };
        mat.needsUpdate = true;
      };
      // Незагруженный 3D-тайл скрыт (visible = false), чтобы никогда не писать в буфер глубины до загрузки текстуры!
      if (is3DRelief) mesh.visible = false;
      targetGroup.add(mesh);

      // Мгновенная подстановка из LRU-кэша (0 мс прогрузка без мыла при зуме и переходах!)
      const seaCheck = !transparent && z >= 11 && url.includes('eox');
      if (seaCheck && this._seaOnlyTileUrls.has(url)) {
        mat.userData.failed = true;
        mesh.visible = false;
        return mesh;
      }

      const cachedTex = this.tileTexCache && this.tileTexCache.get(url);
      if (cachedTex) {
        this.tileTexCache.delete(url);
        this.tileTexCache.set(url, cachedTex);
        if (is3DRelief) {
          mat.userData.cached = true;
          this._tileJobs.push({ mesh, prio: priority, tex: cachedTex, run: show });
          return mesh;
        }
        mat.map = cachedTex;
        mat.color.setHex(0xffffff);
        mat.opacity = is3DRelief ? 0 : opacity;
        mat.userData = { targetOpacity: opacity, loaded: true, cached: true, failed: false, is3DRelief, createdAt: performance.now() };
        mat.needsUpdate = true;
        mesh.visible = true;
        return mesh;
      }

      const isArcGisPlaceholder = (img) => {
        if (z < 14 || transparent || !url.includes('arcgis')) return false;
        try {
          if (!this._tileProbeCanvas) {
            this._tileProbeCanvas = document.createElement('canvas');
            this._tileProbeCanvas.width = 8;
            this._tileProbeCanvas.height = 8;
            this._tileProbeCtx = this._tileProbeCanvas.getContext('2d');
          }
          const pctx = this._tileProbeCtx;
          pctx.clearRect(0, 0, 8, 8);
          pctx.drawImage(img, 0, 0, 8, 8);
          const d = pctx.getImageData(0, 0, 8, 8).data;
          let grayMatches = 0;
          for (let i = 0; i < d.length; i += 4) {
            const r = d[i], g = d[i + 1], b = d[i + 2];
            if (Math.abs(r - g) <= 4 && Math.abs(g - b) <= 4 && r >= 194 && r <= 214) {
              grayMatches++;
            }
          }
          return grayMatches >= 54;
        } catch (_) {
          return false;
        }
      };

      const scheduleLoad = (attempt = 0) => {
        this._enqueueTileLoad({
          url,
          priority: priority + attempt * 0.6,
          isStillNeeded: () => !!mesh.parent,
          onLoad: (tex) => {
            if (!tex.image || tex.image.width < 16 || isArcGisPlaceholder(tex.image)) {
              tex.dispose();
              mat.userData.failed = true;
              return;
            }
            if (seaCheck && this._isSeaOnlyTile(tex.image)) {
              this._seaOnlyTileUrls.add(url);
              tex.dispose();
              mat.userData.failed = true;
              mesh.visible = false;
              return;
            }
            tex.anisotropy = this.maxAnisotropy;
            tex.generateMipmaps = true;
            tex.minFilter = THREE.LinearMipmapLinearFilter;
            tex.magFilter = THREE.LinearFilter;
            if (isPinnedLayer) {
              tex.userData = { ...(tex.userData || {}), pinned: true };
              if (this.israelPinnedLoaded) this.israelPinnedLoaded.add(`satellite:${z}:${tx}:${ty}`);
            }
            if (this.tileTexCache) {
              this.tileTexCache.set(url, tex);
              while (this.tileTexCache.size > this._tileCacheMax) {
                let evicted = false;
                for (const [oldK, oldT] of this.tileTexCache.entries()) {
                  if (oldT && oldT.userData && oldT.userData.pinned) continue;
                  this.tileTexCache.delete(oldK);
                  if (oldT) oldT.dispose();
                  evicted = true;
                  break;
                }
                if (!evicted) break;
              }
            }
            if (!mat || !mesh.parent) return;
            if (is3DRelief) {
              this._tileJobs.push({ mesh, prio: priority, tex, run: show });
              return;
            }
            mat.map = tex;
            mat.color.setHex(0xffffff);
            mat.userData = { targetOpacity: opacity, loaded: true, cached: true, failed: false, is3DRelief, createdAt: mat.userData.createdAt };
            mat.needsUpdate = true;
          },
          onError: () => {
            // НИКОГДА не подставляем чужой тёмный провайдер (иначе появляются чёрные квадраты в море при 404 на Zoom 12+!)
            // На суше повторяем запрос на тот же CDN; в открытом море тайл остаётся скрытым и показывает идеальный Google Zoom 10/6 под ним!
            // Сервер EOX при частых запросах временно отказывает: раньше после третьей неудачи тайл оставался мутным навсегда
            const tries = url.includes('eox.at') ? 6 : 2;
            if (attempt < tries && mesh.parent) {
              setTimeout(() => scheduleLoad(attempt + 1), Math.min(20000, 700 * Math.pow(2.3, attempt)) * (0.8 + 0.4 * Math.random()));
            } else {
              mat.userData.failed = true;
            }
          }
        });
      };
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      scheduleLoad(0);
      return mesh;
    }

    // Тайлы появляются понемногу: за кадр не дольше 3 мс на сетки рельефа и отправку картинок видеокарте
    _runTileJobs() {
      const jobs = this._tileJobs;
      if (!jobs.length) return;
      const t0 = performance.now();
      jobs.sort((a, b) => b.prio - a.prio);
      while (jobs.length && performance.now() - t0 < 3) {
        const j = jobs.pop();
        if (!j.mesh.parent || j.mesh.parent.children.indexOf(j.mesh) < 0) continue;
        this.renderer.initTexture(j.tex);
        j.run(j.tex);
      }
    }

    _disposeMesh(mesh, parent) {
      if (!mesh) return;
      parent.remove(mesh);
      if (mesh.geometry) mesh.geometry.dispose();
      if (mesh.material) {
        // Текстуры из LRU-кэша переиспользуются и освобождаются только при вытеснении из кэша
        if (mesh.material.map && !(mesh.material.userData && mesh.material.userData.cached)) {
          mesh.material.map.dispose();
        }
        mesh.material.dispose();
      }
    }

    _loadMapTiles() {
      this._clearGroup(this.baseGroup4);
      this._clearGroup(this.baseGroup5);
      this._clearGroup(this.labelGroup5);
      this._clearGroup(this.midBaseGroup);
      this._clearGroup(this.dynamicBaseGroup);
      this._clearGroup(this.israelPinnedGroup);
      this._clearGroup(this.detailBaseGroup);
      this._clearGroup(this.dynamicLabelGroup);
      this.midTiles.clear();
      this.dynamicTiles.clear();
      this.israelPinnedKeys.clear();
      if (this.israelPinnedLoaded) this.israelPinnedLoaded.clear();
      if (this._israelPinTimer) {
        clearTimeout(this._israelPinTimer);
        this._israelPinTimer = null;
      }
      this.detailTiles.clear();
      this.lastMidKey = '';
      this.lastDynamicKey = '';
      this.lastDetailKey = '';

      const style = MAP_STYLES[this.mapStyle] || MAP_STYLES.satellite;

      // Внешнее бесшовное продолжение карты мира (Zoom 4, 42 тайла, фоновый приоритет 3.5)
      for (let tx = 6; tx <= 12; tx++) {
        for (let ty = 3; ty <= 8; ty++) {
          // Наивысший приоритет: 42 дешёвых тайла дают сплошную подложку (иначе из космоса видны чёрные дыры, пока грузятся детальные)
          this._addTileMesh(style.baseUrl(4, tx, ty), 4, tx, ty, -9.2, false, 1, this.baseGroup4, null, -1);
        }
      }

      // Быстрый базовый слой Zoom 6 (72 тайла — единая натуральная спутниковая палитра от Египта до Ирана!)
      this.labelGroup5.visible = this.showLabels;
      this.dynamicLabelGroup.visible = false;
      for (let tx = 35; tx <= 43; tx++) {
        for (let ty = 22; ty <= 29; ty++) {
          const prio = 2.6 + Math.hypot(tx - 38, ty - 25) * 0.08;
          this._addTileMesh(style.baseUrl(6, tx, ty), 6, tx, ty, -9, false, 1, this.baseGroup5, null, prio - 3.5);
          if (this.showLabels && style.labelsUrl) {
            this._addTileMesh(style.labelsUrl(6, tx, ty), 6, tx, ty, -5, true, 0.9, this.labelGroup5, null, prio + 0.5);
          }
        }
      }
      // Сразу запускаем загрузку чётких тайлов под текущей камерой (приоритет 0.1!), без конкуренции с фоном!
      this._updateDynamicTiles(this.camState ? this.camState.distance : 280);
      // Через 1.2 с (когда текущий экран уже 100% чёткий) тихо в фоне закрепляем постоянный Zoom 12 на ВСЮ сушу Израиля!
      if (this.mapStyle === 'satellite') {
        this._israelPinTimer = setTimeout(() => {
          this._israelPinTimer = null;
          if (this.mapStyle === 'satellite') this._loadIsraelPinnedTiles();
        }, 1200);
      }
    }

    // Постоянный закреплённый Zoom 12 строго по СУШЕ Израиля (без пустых морских тайлов, фоновый приоритет 6.0 — не мешает камере!)
    _loadIsraelPinnedTiles() {
      if (!this.israelPinnedGroup || this.mapStyle !== 'satellite') return;
      if (this.touchUi) return; // на телефоне Z12 грузится только под камерой (экономия видеопамяти)
      const style = MAP_STYLES.satellite;
      const z = 12;
      const centerT = window.latLonToTile(32.08, 35.10, z);
      // Точные коридоры суши Израиля (от Хермона и Голан до Эйлата, без лишнего открытого моря!)
      const bands = [
        { latMin: 32.72, latMax: 33.36, lonMin: 35.06, lonMax: 35.88 }, // Верхняя Галилея, Хайфа, Кинерет, Голаны, Хермон
        { latMin: 32.12, latMax: 32.72, lonMin: 34.82, lonMax: 35.62 }, // Кармель, Шарон, Самария, Бейт-Шеан
        { latMin: 31.48, latMax: 32.12, lonMin: 34.54, lonMax: 35.50 }, // Тель-Авив, Ашдод, Ашкелон, Иерусалим, Иудея
        { latMin: 30.80, latMax: 31.48, lonMin: 34.34, lonMax: 35.38 }, // Газа, Беэр-Шева, Северный Негев, Димона
        { latMin: 29.48, latMax: 30.80, lonMin: 34.62, lonMax: 35.24 }  // Центральный/Южный Негев, Арава, Эйлат
      ];
      const list = [];
      const seen = new Set();
      bands.forEach((b) => {
        const tl = window.latLonToTile(b.latMax, b.lonMin, z);
        const br = window.latLonToTile(b.latMin, b.lonMax, z);
        for (let tx = tl.tx; tx <= br.tx; tx++) {
          for (let ty = tl.ty; ty <= br.ty; ty++) {
            const k = `${tx}:${ty}`;
            if (seen.has(k)) continue;
            seen.add(k);
            list.push({ tx, ty, d: Math.hypot(tx - centerT.tx, ty - centerT.ty) });
          }
        }
      });
      list.sort((a, b) => a.d - b.d);
      for (let i = 0; i < list.length; i++) {
        const { tx, ty, d } = list[i];
        const key = `satellite:${z}:${tx}:${ty}`;
        this.israelPinnedKeys.add(key);
        const tileUrl = style.baseUrl(z, tx, ty);
        if (this.tileTexCache && this.tileTexCache.has(tileUrl)) {
          this.israelPinnedLoaded.add(key);
        }
        this._addTileMesh(
          tileUrl,
          z,
          tx,
          ty,
          -7.65,
          false,
          1.0,
          this.israelPinnedGroup,
          null,
          6.0 + d * 0.04
        );
      }
      this.israelPinnedGroup.visible = true;
    }

    // Умная динамическая загрузка строго по направлению взгляда (Frustum вперёд к горизонту!) + постоянный Zoom 12 по всему Израилю!
    _updateDynamicTiles(distance, skipDetail = false) {
      // Гистерезис уровней детализации: на границе порога зум не прыгает туда-обратно при лёгком
      // приближении/отдалении. Новый уровень включается, только когда камера ушла за порог на 12%.
      const pickZ = (thresholds, prevZ) => {
        const zAt = (k) => {
          for (const [d, z] of thresholds) if (distance <= d * k) return z;
          return thresholds.fallback;
        };
        const lo = zAt(0.88);
        const hi = zAt(1.12);
        if (!Number.isFinite(prevZ)) return zAt(1);
        return Math.max(lo, Math.min(hi, prevZ));
      };
      const dynThresholds = [[36, 12], [125, 11], [260, 10], [480, 9], [800, 8]];
      dynThresholds.fallback = 7;
      let targetZ = pickZ(dynThresholds, this._lodDynZ);
      this._lodDynZ = targetZ;
      // Тактическая карта ArcGIS Dark Gray имеет полную чёткую прогрузку до Zoom 10 (без белых/отсутствующих тайлов!)
      if (this.mapStyle === 'tactical' && targetZ > 10) targetZ = 10;

      if (this.israelPinnedGroup) {
        // Дальше ~500 км тайл Z12 занимает считаные пиксели и ничем не отличается от Z10 под ним, а стоил 526 отрисовок за кадр
        this.israelPinnedGroup.visible = this.mapStyle === 'satellite' && targetZ >= 11;
      }

      const camYaw = this.camState ? this.camState.yaw : 0;
      const camPitch = this.camState ? this.camState.pitch : 0.6;
      // 8 секторов компаса (шаг 45°) — при лёгком повороте камеры не перезапускает всю очередь тайлов!
      const yawSector = Math.round((((camYaw % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2) * 8) % 8;
      const sectorYaw = (yawSector / 8) * Math.PI * 2;
      const lookFwdX = -Math.sin(sectorYaw);
      const lookFwdZ = -Math.cos(sectorYaw);
      const isTopDown = camPitch >= 1.12;

      // Умный конус обзора: 360° ядро вокруг камеры + вытянутый конус ±78° СТРОГО ВПЕРЁД к горизонту!
      const frustumOffsets = (coreRad, fwdRad) => {
        const list = [];
        if (isTopDown) {
          const symRad = Math.max(coreRad, Math.round(fwdRad * 0.56));
          const r2Max = symRad * symRad + 2;
          for (let dx = -symRad; dx <= symRad; dx++) {
            for (let dy = -symRad; dy <= symRad; dy++) {
              if (dx * dx + dy * dy > r2Max) continue;
              list.push([dx, dy]);
            }
          }
        } else {
          const core2 = coreRad * coreRad + 1;
          const fwd2 = fwdRad * fwdRad + 2;
          for (let dx = -fwdRad; dx <= fwdRad; dx++) {
            for (let dy = -fwdRad; dy <= fwdRad; dy++) {
              const d2 = dx * dx + dy * dy;
              if (d2 <= core2) {
                list.push([dx, dy]);
              } else if (d2 <= fwd2) {
                const dist = Math.sqrt(d2);
                const dot = (dx * lookFwdX + dy * lookFwdZ) / dist;
                if (dot >= 0.20) {
                  list.push([dx, dy]);
                }
              }
            }
          }
        }
        list.sort((a, b) => a[0] * a[0] + a[1] * a[1] - (b[0] * b[0] + b[1] * b[1]));
        return list;
      };

      const spiralOffsets = (rad, circular = false) => {
        const list = [];
        const r2Max = rad * rad + 2;
        for (let dx = -rad; dx <= rad; dx++) {
          for (let dy = -rad; dy <= rad; dy++) {
            if (circular && dx * dx + dy * dy > r2Max) continue;
            list.push([dx, dy]);
          }
        }
        list.sort((a, b) => a[0] * a[0] + a[1] * a[1] - (b[0] * b[0] + b[1] * b[1]));
        return list;
      };

      this.labelGroup5.visible = this.showLabels && targetZ === 6;
      this.dynamicLabelGroup.visible = this.showLabels && targetZ > 6;

      const center = window.xzToLatLon(this.camState.targetX, this.camState.targetZ);
      const style = MAP_STYLES[this.mapStyle] || MAP_STYLES.satellite;

      // 1. Дальний бесшовный фон (Zoom 10 под Zoom 12 покрывает и море, и сушу на 400+ км без 404 в море!)
      let midZ = targetZ >= 12 ? 10 : targetZ === 11 ? 9 : targetZ >= 8 ? targetZ - 1 : 0;
      if (this.mapStyle === 'tactical' && midZ > 9) midZ = 9;
      if (midZ >= 7) {
        const mt = window.latLonToTile(center.lat, center.lon, midZ);
        const midCore = 4;
        const midFwd = (midZ === 10 ? 11 : midZ === 9 ? 9 : 7) - (this.touchUi ? 2 : 0);
        const midKeyNow = `${this.mapStyle}:${midZ}:${mt.tx}:${mt.ty}:${isTopDown ? 'td' : yawSector}`;
        if (midKeyNow !== this.lastMidKey) {
          this.lastMidKey = midKeyNow;
          const midMax = Math.pow(2, midZ) - 1;
          const midNeeded = new Set();

          for (const [dx, dy] of frustumOffsets(midCore, midFwd)) {
              const x = Math.max(0, Math.min(midMax, mt.tx + dx));
              const y = Math.max(0, Math.min(midMax, mt.ty + dy));
              const k = `${this.mapStyle}:${midZ}:${x}:${y}`;
              midNeeded.add(k);
              const aMap = this._getEdgeAlphaMap(dx, dy, midFwd);
              if (!this.midTiles.has(k)) {
                const baseMesh = this._addTileMesh(
                  style.baseUrl(midZ, x, y),
                  midZ,
                  x,
                  y,
                  -8.4,
                  false,
                  1.0,
                  this.midBaseGroup,
                  aMap,
                  1.4 + Math.hypot(dx, dy) * 0.10
                );
                // Грубый слой рельефа чуть ниже точного: в местах наложения LOD их поверхности не пересекаются
                // (иначе depthTest рисует длинную прямую линию стыка с полосой растянутой текстуры под ПУ)
                if (baseMesh) setTileY(baseMesh, MID_TILE_SINK);
                this.midTiles.set(k, { baseMesh, retired: false });
              } else {
                const entry = this.midTiles.get(k);
                entry.retired = false;
                setTileRetired(entry.baseMesh, false);
                entry.baseMesh.renderOrder = -8.4;
                setTileY(entry.baseMesh, MID_TILE_SINK);
                if (!(entry.baseMesh.material.userData && entry.baseMesh.material.userData.is3DRelief) && entry.baseMesh.material.alphaMap !== aMap) {
                  entry.baseMesh.material.alphaMap = aMap;
                  entry.baseMesh.material.needsUpdate = true;
                }
              }
          }
          for (const [k, entry] of this.midTiles.entries()) {
            if (!midNeeded.has(k)) {
              entry.retired = true;
              setTileRetired(entry.baseMesh, true);
              entry.baseMesh.renderOrder = -8.6;
              if (entry.baseMesh.material && entry.baseMesh.material.userData && entry.baseMesh.material.userData.is3DRelief) {
                setTileY(entry.baseMesh, -0.006);
              }
            }
          }
        }
      } else if (this.midTiles.size > 0) {
        this._clearGroup(this.midBaseGroup);
        this.midTiles.clear();
        this.lastMidKey = '';
      }

      // 2. Основной сверхчёткий слой по направлению взгляда (быстрая прогрузка без перегрузки очереди!)
      const { tx, ty } = window.latLonToTile(center.lat, center.lon, targetZ);
      const dynCore = this.touchUi ? 4 : 5;
      const dynFwd = (this.touchUi ? -3 : 0) + (
        targetZ === 12
          ? 14 // ~120 км вперёд по взгляду на сверхчётком Zoom 12 + 360 км Zoom 10 без стыков!
          : targetZ === 11
            ? 13 // ~215 км вперёд на Zoom 11!
            : targetZ === 10
              ? 12 // ~400 км вперёд на Zoom 10!
              : targetZ === 9
                ? 10 // ~660 км вперёд на Zoom 9!
                : targetZ === 8
                  ? 8 // ~1060 км вперёд на Zoom 8!
                  : 6); // ±1600 км на Zoom 7 из космоса!
      const keyNow = `${this.mapStyle}:${targetZ}:${tx}:${ty}:${isTopDown ? 'td' : yawSector}:${this.showLabels ? 1 : 0}`;
      if (keyNow !== this.lastDynamicKey) {
        this.lastDynamicKey = keyNow;
        const maxTile = Math.pow(2, targetZ) - 1;
        const neededKeys = new Set();

        for (const [dx, dy] of frustumOffsets(dynCore, dynFwd)) {
            const x = Math.max(0, Math.min(maxTile, tx + dx));
            const y = Math.max(0, Math.min(maxTile, ty + dy));
            const k = `${this.mapStyle}:${targetZ}:${x}:${y}`;
            // Пропускаем тайл ТОЛЬКО если он УЖЕ полностью прогружен в israelPinnedGroup (иначе грузим немедленно с приоритетом 0.1!)
            if (targetZ === 12 && this.mapStyle === 'satellite' && this.israelPinnedLoaded && this.israelPinnedLoaded.has(k)) {
              continue;
            }
            neededKeys.add(k);

            const alphaMap = this._getEdgeAlphaMap(dx, dy, dynFwd);
            const dynPrio = (dx * dx + dy * dy <= 9 ? 0.10 : 0.65) + Math.hypot(dx, dy) * 0.07;
            if (!this.dynamicTiles.has(k)) {
              const baseMesh = this._addTileMesh(
                style.baseUrl(targetZ, x, y),
                targetZ,
                x,
                y,
                -7.8,
                false,
                1.0,
                this.dynamicBaseGroup,
                alphaMap,
                dynPrio
              );
              const labelMesh =
                this.showLabels && style.labelsUrl
                  ? this._addTileMesh(
                      style.labelsUrl(targetZ, x, y),
                      targetZ,
                      x,
                      y,
                      -4.8,
                      true,
                      0.95,
                      this.dynamicLabelGroup,
                      alphaMap,
                      dynPrio + 0.6
                    )
                  : null;
              if (baseMesh) setTileY(baseMesh, DYN_TILE_SINK); // ниже детального/z12, выше mid
              this.dynamicTiles.set(k, { baseMesh, labelMesh, z: targetZ, retired: false });
            } else {
              const entry = this.dynamicTiles.get(k);
              entry.retired = false;
              setTileRetired(entry.baseMesh, false);
              entry.baseMesh.renderOrder = -7.8;
              setTileY(entry.baseMesh, DYN_TILE_SINK);
              if (entry.labelMesh) entry.labelMesh.renderOrder = -4.8;
              if (!(entry.baseMesh.material.userData && entry.baseMesh.material.userData.is3DRelief) && entry.baseMesh.material.alphaMap !== alphaMap) {
                entry.baseMesh.material.alphaMap = alphaMap;
                entry.baseMesh.material.needsUpdate = true;
              }
              if (entry.labelMesh && entry.labelMesh.material.alphaMap !== alphaMap) {
                entry.labelMesh.material.alphaMap = alphaMap;
                entry.labelMesh.material.needsUpdate = true;
              }
            }
        }

        for (const [k, entry] of this.dynamicTiles.entries()) {
          if (!neededKeys.has(k)) {
            entry.retired = true;
            setTileRetired(entry.baseMesh, true);
            entry.baseMesh.renderOrder = -8.1;
            // НИКОГДА не отключаем depthTest на устаревших 3D-тайлах — просто сдвигаем чуть ниже новых (-0.004)!
            if (entry.baseMesh.material && entry.baseMesh.material.userData && entry.baseMesh.material.userData.is3DRelief) {
              setTileY(entry.baseMesh, -0.004);
            }
            if (entry.labelMesh) entry.labelMesh.renderOrder = -5.1;
          }
        }
      }

      // 3. Ультра-чёткий слой прямо у земли ВЕЗДЕ (Zoom 13→14→15→16 везде + Zoom 17 в Израиле/Леванте)
      // На сверхбыстром ускоренном пролёте (skipDetail = true) не перегружаем GPU лишними Zoom 15/16 тайлами — держим стабильные 60 FPS!
      let detailZ = 0;
      if (this.mapStyle === 'satellite' && !skipDetail) {
        const inLevantHiRes = center.lat >= 29.0 && center.lat <= 34.2 && center.lon >= 33.4 && center.lon <= 36.8;
        const detThresholds = [[0.16, 16], [0.65, 15], [2.4, 14], [8.0, 13]];
        if (inLevantHiRes) detThresholds.unshift([0.045, 17]);
        detThresholds.fallback = 0;
        detailZ = pickZ(detThresholds, this._lodDetailZ);
      }
      this._lodDetailZ = detailZ;
      const satMaxZ = (MAP_STYLES[this.mapStyle] || MAP_STYLES.satellite).maxZoom;
      if (satMaxZ && detailZ > satMaxZ) detailZ = satMaxZ;
      if (detailZ >= 13) {
        const dt = window.latLonToTile(center.lat, center.lon, detailZ);
        const detailKeyNow = `${this.mapStyle}:${detailZ}:${dt.tx}:${dt.ty}`;
        if (detailKeyNow !== this.lastDetailKey) {
          this.lastDetailKey = detailKeyNow;
          const dRad = 3; // Круговой радиус 3 (~29 ультра-тайлов, центральные с наивысшим приоритетом 0.0!)
          const dMax = Math.pow(2, detailZ) - 1;
          const dNeeded = new Set();

          for (const [dx, dy] of spiralOffsets(dRad, true)) {
              const x = Math.max(0, Math.min(dMax, dt.tx + dx));
              const y = Math.max(0, Math.min(dMax, dt.ty + dy));
              const k = `${this.mapStyle}:${detailZ}:${x}:${y}`;
              dNeeded.add(k);
              const aMap = this._getEdgeAlphaMap(dx, dy, dRad);
              const detPrio = (dx * dx + dy * dy <= 2 ? 0.0 : 0.7) + Math.hypot(dx, dy) * 0.08;
              if (!this.detailTiles.has(k)) {
                const baseMesh = this._addTileMesh(
                  style.baseUrl(detailZ, x, y),
                  detailZ,
                  x,
                  y,
                  -7.2,
                  false,
                  1.0,
                  this.detailBaseGroup,
                  aMap,
                  detPrio
                );
                this.detailTiles.set(k, { baseMesh, z: detailZ, retired: false });
              } else {
                const entry = this.detailTiles.get(k);
                entry.retired = false;
                setTileRetired(entry.baseMesh, false);
                entry.baseMesh.renderOrder = -7.2;
                setTileY(entry.baseMesh, 0);
                if (!(entry.baseMesh.material.userData && entry.baseMesh.material.userData.is3DRelief) && entry.baseMesh.material.alphaMap !== aMap) {
                  entry.baseMesh.material.alphaMap = aMap;
                  entry.baseMesh.material.needsUpdate = true;
                }
              }
          }
          for (const [k, entry] of this.detailTiles.entries()) {
            if (!dNeeded.has(k)) {
              entry.retired = true;
              setTileRetired(entry.baseMesh, true);
              entry.baseMesh.renderOrder = -7.45;
              if (entry.baseMesh.material && entry.baseMesh.material.userData && entry.baseMesh.material.userData.is3DRelief) {
                setTileY(entry.baseMesh, -0.0008);
              }
            }
          }
        }
      } else if (this.detailTiles.size > 0) {
        this._clearGroup(this.detailBaseGroup);
        this.detailTiles.clear();
        this.lastDetailKey = '';
      }
    }

    // Лёгкая фоновая предзагрузка тайлов через общую очередь с низким приоритетом 5.0 (НИКОГДА не тормозит текущие видимые тайлы!)
    _preloadLocationTiles(lat, lon, zooms = [12, 15], radius = 0) {
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || !this.tileTexCache) return;
      const style = MAP_STYLES[this.mapStyle] || MAP_STYLES.satellite;
      const inLevantHiRes = lat >= 29.0 && lat <= 34.2 && lon >= 33.4 && lon <= 36.8;
      const maxAllowedZ = this.mapStyle === 'tactical' ? 10 : Math.min(style.maxZoom || 99, inLevantHiRes ? 16 : 15);

      for (const z of zooms) {
        if (z > maxAllowedZ) continue;
        const { tx, ty } = window.latLonToTile(lat, lon, z);
        const maxT = Math.pow(2, z) - 1;
        for (let dx = -radius; dx <= radius; dx++) {
          for (let dy = -radius; dy <= radius; dy++) {
            const x = Math.max(0, Math.min(maxT, tx + dx));
            const y = Math.max(0, Math.min(maxT, ty + dy));
            const url = style.baseUrl(z, x, y);
            if (this.tileTexCache.has(url) || this._preloadingUrls.has(url) || this._seaOnlyTileUrls.has(url)) continue;
            this._preloadingUrls.add(url);
            this._enqueueTileLoad({
              url,
              priority: 5.0,
              isStillNeeded: () => !this.tileTexCache.has(url),
              onCancel: () => this._preloadingUrls.delete(url),
              onLoad: (tex) => {
                this._preloadingUrls.delete(url);
                if (!tex.image || tex.image.width < 16) {
                  tex.dispose();
                  return;
                }
                // тайл сплошного моря не нужен и в предзагрузке: иначе он встал бы тёмным квадратом
                if (z >= 11 && url.includes('eox') && this._isSeaOnlyTile(tex.image)) {
                  this._seaOnlyTileUrls.add(url);
                  tex.dispose();
                  return;
                }
                if (z >= 14) {
                  try {
                    if (!this._tileProbeCanvas) {
                      this._tileProbeCanvas = document.createElement('canvas');
                      this._tileProbeCanvas.width = 8;
                      this._tileProbeCanvas.height = 8;
                      this._tileProbeCtx = this._tileProbeCanvas.getContext('2d');
                    }
                    const pctx = this._tileProbeCtx;
                    pctx.clearRect(0, 0, 8, 8);
                    pctx.drawImage(tex.image, 0, 0, 8, 8);
                    const d = pctx.getImageData(0, 0, 8, 8).data;
                    let gray = 0;
                    for (let i = 0; i < d.length; i += 4) {
                      if (Math.abs(d[i] - d[i + 1]) <= 4 && Math.abs(d[i + 1] - d[i + 2]) <= 4 && d[i] >= 194 && d[i] <= 214) {
                        gray++;
                      }
                    }
                    if (gray >= 54) {
                      tex.dispose();
                      return;
                    }
                  } catch (_) {}
                }
                tex.anisotropy = this.maxAnisotropy;
                tex.generateMipmaps = true;
                tex.minFilter = THREE.LinearMipmapLinearFilter;
                tex.magFilter = THREE.LinearFilter;
                this.tileTexCache.set(url, tex);
                while (this.tileTexCache.size > this._tileCacheMax) {
                  let evicted = false;
                  for (const [oldK, oldT] of this.tileTexCache.entries()) {
                    if (oldT && oldT.userData && oldT.userData.pinned) continue;
                    this.tileTexCache.delete(oldK);
                    if (oldT) oldT.dispose();
                    evicted = true;
                    break;
                  }
                  if (!evicted) break;
                }
              },
              onError: () => {
                this._preloadingUrls.delete(url);
              }
            });
          }
        }
      }
    }

    // Полная предварительная загрузка и GPU-прогрев ВСЕХ тайлов сцен Трейлера ДО первого кадра (0 подгрузок и 0 лагов во время просмотра!)
    _preloadTrailerAssetsSync(onProgress, onDone) {
      const style = MAP_STYLES[this.mapStyle] || MAP_STYLES.satellite;
      const points = [];
      const launchers = [
        this.padLaunchers && this.padLaunchers.drone && this.padLaunchers.drone[0],
        this.mlrsLaunchers && this.mlrsLaunchers[0],
        this.padLaunchers && this.padLaunchers.cruise && this.padLaunchers.cruise[0],
        this.shahabLaunchers && this.shahabLaunchers.ballisticMid && this.shahabLaunchers.ballisticMid[0],
        this.shahabLaunchers && this.shahabLaunchers.ballisticSpace && this.shahabLaunchers.ballisticSpace[0]
      ];
      launchers.forEach((l, idx) => {
        if (l && Number.isFinite(l.lat) && Number.isFinite(l.lon)) {
          const inLevant = l.lat >= 29.0 && l.lat <= 34.2 && l.lon >= 33.4 && l.lon <= 36.8;
          // Точное совпадение уровней зума с _updateDynamicTiles при крупном плане ПУ (distance <= 0.015)!
          const detailZ = inLevant ? 17 : 16;
          points.push({ lat: l.lat, lon: l.lon, zooms: [detailZ, 12, 9], radius: 2, prio: idx === 0 ? -2.0 : -1.5 });
        }
      });
      if (this.systems && this.systems.length) {
        this.systems.forEach((sys) => {
          if (sys && sys.centerXZ) {
            const ll = window.xzToLatLon(sys.centerXZ.x, sys.centerXZ.z);
            const inLevant = ll.lat >= 29.0 && ll.lat <= 34.2 && ll.lon >= 33.4 && ll.lon <= 36.8;
            const detailZ = inLevant ? 17 : 16;
            points.push({ lat: ll.lat, lon: ll.lon, zooms: [detailZ, 12, 9], radius: 2, prio: -1.9 });
          }
        });
      }
      // Гранд-финал (вид со стороны Саудовской Аравии, distance = 185 → targetZ = 9, midZ = 8)
      points.push({ lat: 32.1, lon: 37.6, zooms: [9, 8], radius: 2, prio: -1.0 });

      const urls = [];
      const seen = new Set();
      points.forEach((pt) => {
        const inLevant = pt.lat >= 29.0 && pt.lat <= 34.2 && pt.lon >= 33.4 && pt.lon <= 36.8;
        const maxZ = this.mapStyle === 'tactical' ? 10 : Math.min(style.maxZoom || 99, inLevant ? 17 : 16);
        pt.zooms.forEach((z) => {
          if (z > maxZ) return;
          const { tx, ty } = window.latLonToTile(pt.lat, pt.lon, z);
          const maxT = Math.pow(2, z) - 1;
          const r = pt.radius;
          for (let dx = -r; dx <= r; dx++) {
            for (let dy = -r; dy <= r; dy++) {
              const x = Math.max(0, Math.min(maxT, tx + dx));
              const y = Math.max(0, Math.min(maxT, ty + dy));
              const url = style.baseUrl(z, x, y);
              if (!seen.has(url) && !this.tileTexCache.has(url)) {
                seen.add(url);
                urls.push({ url, z, prio: pt.prio + Math.hypot(dx, dy) * 0.02 });
              }
            }
          }
        });
      });

      if (urls.length === 0) {
        if (onProgress) onProgress(100);
        if (onDone) onDone();
        return;
      }

      let finished = false;
      let doneCount = 0;
      const total = urls.length;
      const complete = () => {
        if (finished) return;
        finished = true;
        clearTimeout(safetyTimer);
        if (onProgress) onProgress(100);
        if (onDone) onDone();
      };
      // Страховочный лимит 14 с на случай очень медленного соединения (обычно занимает 2–4 с, повторно — 0 с!)
      const safetyTimer = setTimeout(complete, 14000);
      this.trailerTimers.push(safetyTimer);

      const markOne = () => {
        doneCount++;
        const pct = Math.min(99, Math.round((doneCount / total) * 100));
        if (onProgress) onProgress(pct);
        if (doneCount >= total) complete();
      };

      urls.forEach(({ url, z, prio }) => {
        this._enqueueTileLoad({
          url,
          priority: prio, // Максимальный приоритет — качаем сразу перед стартом Трейлера!
          isStillNeeded: () => this.trailerRunning && this._trailerPhase === 'preloading' && !finished,
          onCancel: () => markOne(),
          onLoad: (tex) => {
            if (tex.image && tex.image.width >= 16) {
              let isPlaceholder = false;
              if (z >= 14) {
                try {
                  if (!this._tileProbeCanvas) {
                    this._tileProbeCanvas = document.createElement('canvas');
                    this._tileProbeCanvas.width = 8;
                    this._tileProbeCanvas.height = 8;
                    this._tileProbeCtx = this._tileProbeCanvas.getContext('2d');
                  }
                  const pctx = this._tileProbeCtx;
                  pctx.clearRect(0, 0, 8, 8);
                  pctx.drawImage(tex.image, 0, 0, 8, 8);
                  const d = pctx.getImageData(0, 0, 8, 8).data;
                  let gray = 0;
                  for (let i = 0; i < d.length; i += 4) {
                    if (Math.abs(d[i] - d[i + 1]) <= 4 && Math.abs(d[i + 1] - d[i + 2]) <= 4 && d[i] >= 194 && d[i] <= 214) {
                      gray++;
                    }
                  }
                  if (gray >= 54) isPlaceholder = true;
                } catch (_) {}
              }
              if (!isPlaceholder) {
                tex.anisotropy = this.maxAnisotropy;
                tex.generateMipmaps = true;
                tex.minFilter = THREE.LinearMipmapLinearFilter;
                tex.magFilter = THREE.LinearFilter;
                // Заранее загружаем текстуру в видеопамять GPU (убирает микрофриз texImage2D во время Трейлера!)
                if (this.renderer && typeof this.renderer.initTexture === 'function') {
                  try {
                    this.renderer.initTexture(tex);
                  } catch (_) {}
                }
                this.tileTexCache.set(url, tex);
                while (this.tileTexCache.size > this._tileCacheMax) {
                  let evicted = false;
                  for (const [oldK, oldT] of this.tileTexCache.entries()) {
                    if (oldT && oldT.userData && oldT.userData.pinned) continue;
                    this.tileTexCache.delete(oldK);
                    if (oldT) oldT.dispose();
                    evicted = true;
                    break;
                  }
                  if (!evicted) break;
                }
              } else {
                tex.dispose();
              }
            } else {
              tex.dispose();
            }
            markOne();
          },
          onError: () => {
            markOne();
          }
        });
      });
    }

    // Удаляет старые тайлы только после полной загрузки и проявления новых (0 вспышек и 0 зависаний на 404/заглушках!)
    // Плитки грубых слоёв, целиком закрытые готовыми плитками точного слоя, не рисуются: на экране их не видно, а стоили
    // они треть всех отрисовок и по лишнему полному проходу экрана на каждый слой. Закрывают только слои Z ≤ 10: у Z11+
    // вода прозрачная. Соседи по краю тоже должны быть закрыты, иначе под приподнятый рельеф был бы виден просвет
    _hideCoveredTiles() {
      const solid = this._solidTiles || (this._solidTiles = [new Map(), new Map()]);
      const cells = [this.dynamicBaseGroup, this.midBaseGroup];
      let sig = '';
      cells.forEach((g, i) => {
        const byZ = solid[i];
        for (const set of byZ.values()) set.clear();
        let n = 0, h = 0;
        for (const m of g.children) {
          const t = m.userData.tile, ud = m.material.userData;
          if (!t || t.z > 10 || !ud.loaded || !ud.is3DRelief || !m.visible || m.material.opacity < ud.targetOpacity || ud.targetOpacity < 1) continue;
          let set = byZ.get(t.z);
          if (!set) byZ.set(t.z, (set = new Set()));
          const k = t.x * 65536 + t.y;
          set.add(k);
          n++;
          h = (h + Math.imul(k + t.z, 2654435761)) | 0;
        }
        sig += `${n}:${h}|${g.visible ? 1 : 0}|`;
      });
      sig += `${this.midBaseGroup.children.length}:${this.baseGroup5.children.length}:${this.baseGroup4.children.length}`;
      if (sig === this._solidSig) return;
      this._solidSig = sig;
      const covered = (t, byZ) => {
        for (const [z, set] of byZ) {
          const d = z - t.z;
          if (d < 1 || set.size < (1 << d) * (1 << d)) continue;
          const x0 = (t.x << d) - 1, x1 = ((t.x + 1) << d), y0 = (t.y << d) - 1, y1 = ((t.y + 1) << d);
          let all = true;
          for (let x = x0; x <= x1 && all; x++) for (let y = y0; y <= y1; y++) if (!set.has(x * 65536 + y)) { all = false; break; }
          if (all) return true;
        }
        return false;
      };
      const mark = (g, over) => {
        for (const m of g.children) if (m.userData.tile) m.layers.mask = over.some((b) => covered(m.userData.tile, b)) ? 0 : 1;
      };
      const dyn = this.dynamicBaseGroup.visible ? [solid[0]] : [], both = this.midBaseGroup.visible ? [...dyn, solid[1]] : dyn;
      mark(this.midBaseGroup, dyn);
      mark(this.baseGroup5, both);
      mark(this.baseGroup4, both);
    }

    _cleanupRetiredTiles(tileMap, baseGroup, labelGroup) {
      let activeTotal = 0;
      let activeReady = 0;
      let hasRetired = false;
      const nowMs = performance.now();

      for (const entry of tileMap.values()) {
        if (entry.retired) {
          hasRetired = true;
        } else {
          activeTotal++;
          const mat = entry.baseMesh.material;
          const ud = mat && mat.userData;
          if (
            (ud && ud.loaded && mat.opacity >= ud.targetOpacity - 0.05) ||
            (ud && ud.failed) ||
            (ud && ud.createdAt && nowMs - ud.createdAt > 6500)
          ) {
            activeReady++;
          }
        }
      }

      if (hasRetired && activeTotal && activeReady < activeTotal) {
        // Не ждём весь новый слой: старый тайл убираем, как только его место закрыл новый, более крупный.
        // Иначе при быстром подъёме копилось 1500 лишних тайлов
        const drop = [];
        for (const [k, entry] of tileMap.entries()) {
          if (!entry.retired) continue;
          let gone = !entry.baseMesh.material.userData.loaded;
          if (!gone) {
            const [style, z, x, y] = k.split(':');
            for (let up = 1; up <= 4 && !gone; up++) {
              const a = tileMap.get(`${style}:${z - up}:${x >> up}:${y >> up}`);
              const m = a && !a.retired && a.baseMesh.material;
              gone = !!(m && m.userData.loaded && m.opacity >= m.userData.targetOpacity - 0.05);
            }
          }
          if (gone) drop.push([k, entry]);
        }
        for (const [k, entry] of drop) {
          this._disposeMesh(entry.baseMesh, baseGroup);
          if (entry.labelMesh && labelGroup) this._disposeMesh(entry.labelMesh, labelGroup);
          tileMap.delete(k);
        }
      } else if (hasRetired && (activeTotal === 0 || activeReady >= activeTotal)) {
        for (const [k, entry] of tileMap.entries()) {
          if (entry.retired) {
            this._disposeMesh(entry.baseMesh, baseGroup);
            if (entry.labelMesh && labelGroup) {
              this._disposeMesh(entry.labelMesh, labelGroup);
            }
            tileMap.delete(k);
          }
        }
      }
    }

    // Точные реальные границы только между странами (Natural Earth 1:10m admin_0 — без областей!)
    async _loadRealCountryBorders() {
      // Вырезка по региону лежит на самом сайте; исходник — Natural Earth, общественное достояние
      const urls = ['data/borders.geojson'];

      let geojson = null;
      for (const url of urls) {
        try {
          const res = await fetch(url);
          if (res.ok) {
            geojson = await res.json();
            break;
          }
        } catch (_) {}
      }
      if (!geojson || !geojson.features) return;

      const borderGroup = new THREE.Group();
      const normalPositions = [];
      const israelPositions = [];
      const farPositions = [];

      const inRegion = (lon, lat) => lon >= -20 && lon <= 85 && lat >= 0 && lat <= 62;
      // Рельеф есть только рядом с Израилем: дальние границы лежат на плоской карте, дробить их незачем
      const nearRelief = (lon, lat) => lon >= 32 && lon <= 56 && lat >= 22 && lat <= 40.5;
      const nearIsrael = (lon, lat) => lon >= 34.1 && lon <= 36.0 && lat >= 29.4 && lat <= 33.45;

      const addLine = (coords) => {
        for (let i = 0; i < coords.length - 1; i++) {
          const [lon1, lat1] = coords[i];
          const [lon2, lat2] = coords[i + 1];
          if (!inRegion(lon1, lat1) && !inRegion(lon2, lat2)) continue;
          const p1 = window.latLonToXZ(lat1, lon1);
          const p2 = window.latLonToXZ(lat2, lon2);
          const target = nearIsrael(lon1, lat1) && nearIsrael(lon2, lat2)
            ? israelPositions
            : nearRelief(lon1, lat1) && nearRelief(lon2, lat2) ? normalPositions : farPositions;
          // Дробим отрезки границы (около Израиля каждые ~480 м!), чтобы линия плотно огибала крутые склоны и не пропадала на переднем плане!
          const segLen = Math.hypot(p2.x - p1.x, p2.z - p1.z);
          const stepSize = target === israelPositions ? 0.12 : target === farPositions ? 25 : 0.35;
          const steps = Math.max(1, Math.min(48, Math.ceil(segLen / stepSize)));
          for (let s = 0; s < steps; s++) {
            const t0 = s / steps;
            const t1 = (s + 1) / steps;
            target.push(
              p1.x + (p2.x - p1.x) * t0, 0, p1.z + (p2.z - p1.z) * t0,
              p1.x + (p2.x - p1.x) * t1, 0, p1.z + (p2.z - p1.z) * t1
            );
          }
        }
      };

      for (const f of geojson.features) {
        const g = f.geometry;
        if (!g) continue;
        if (g.type === 'LineString') {
          addLine(g.coordinates);
        } else if (g.type === 'MultiLineString') {
          for (const line of g.coordinates) addLine(line);
        }
      }

      this.borderLines = [];
      this.borderOutline = [];
      const addBorders = (positions, color, filmOpacity, opacity, order) => {
        if (!positions.length) return;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        const line = new THREE.LineSegments(geo, pullBorderDepth(fadeLineInHaze(new THREE.LineBasicMaterial({ color, transparent: true, opacity: filmOpacity, depthWrite: false }))));
        line.renderOrder = order;
        borderGroup.add(line);
        this.borderLines.push(line);
        for (const [c, o, dx, dy, k] of [
          [0x020617, 0.55, -1, 0, 0], [0x020617, 0.55, 0, -1, 0], [0x020617, 0.55, 2, 1, 0], [0x020617, 0.55, 1, 2, 0],
          [color, opacity, 0, 0, 1], [color, opacity, 1, 0, 1], [color, opacity, 0, 1, 1]
        ]) {
          const l = new THREE.LineSegments(geo, borderLineMat(c, o, dx, dy));
          l.renderOrder = order - 0.4 + k * 0.2;
          borderGroup.add(l);
          this.borderLines.push(l);
          this.borderOutline.push(l);
        }
        this.borderOutline.push(line);
        line.userData.film = true;
        if (!filmOpacity) line.material.visible = false; // в фильмах дальних границ нет, как и раньше
      };
      addBorders(normalPositions, 0xf1f5f9, 0.36, 0.62, -3);
      addBorders(farPositions, 0xf1f5f9, 0, 0.62, -3);
      addBorders(israelPositions, 0x38bdf8, 0.62, 0.8, -2);

      this.borderGroup = borderGroup;
      this.borderGroup.visible = this.showBorders;
      this.scene.add(borderGroup);
      this._drapeBordersToTerrain();
    }

    setMapStyle(style) {
      if (this.mapStyle === style) return;
      this.mapStyle = style;
      this._loadMapTiles();
    }

    _buildRangeRings() {
      const ringsKm = [100, 300, 1000, 2400];
      const group = new THREE.Group();
      ringsKm.forEach((km) => {
        const r = km * window.KM_TO_UNITS;
        const pts = [];
        for (let i = 0; i <= 128; i++) {
          const a = (i / 128) * Math.PI * 2;
          pts.push(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
        }
        const geo = new THREE.BufferGeometry().setFromPoints(pts);
        const mat = new THREE.LineBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: km === 2400 ? 0.12 : 0.08
        });
        group.add(new THREE.Line(geo, fadeLineInHaze(mat))); // без дымки дальние кольца сливались в черту на горизонте
      });
      this.rangeRingsGroup = group;
      this.rangeRingsGroup.visible = this.systems.length > 0;
      this.scene.add(group);
    }

    _buildAltitudeTower() {
      this.altitudeLabels = [];
      const x = -110;
      const z = 0;
      const maxY = 400 * window.KM_TO_UNITS;

      const lineGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(x, 0, z),
        new THREE.Vector3(x, maxY, z)
      ]);
      const lineMat = new THREE.LineBasicMaterial({
        color: 0x94a3b8,
        transparent: true,
        opacity: 0.45
      });
      this.scene.add(new THREE.Line(lineGeo, lineMat));

      const marks = [
        { km: 10, text: '10 км', color: '#38bdf8' },
        { km: 25, text: '25 км', color: '#a78bfa' },
        { km: 50, text: '50 км', color: '#f59e0b' },
        { km: 100, text: '100 км · Космос', color: '#e2e8f0' },
        { km: 400, text: '400 км', color: '#fb7185' }
      ];

      marks.forEach((m) => {
        const y = m.km * window.KM_TO_UNITS;
        const tickGeo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(x, y, z),
          new THREE.Vector3(x + 6, y, z)
        ]);
        this.scene.add(
          new THREE.Line(tickGeo, new THREE.LineBasicMaterial({ color: m.color }))
        );
        const sprite = makeLabelSprite(m.text, m.color);
        sprite.position.set(x - 10, y, z);
        this.scene.add(sprite);
        this.altitudeLabels.push(sprite);
      });
    }

    _buildDomes() {
      this.domeObjects = {};
      this.domeLabels = [];

      this.systems.forEach((sys) => {
        this._createDomeForSystem(sys);
      });

      this._updateDomeHighlight();
    }

    _createDomeForSystem(sys) {
      const center = window.latLonToXZ(sys.centerLatLon[0], sys.centerLatLon[1]);
      sys.centerXZ = center;

      const R = sys.rangeKm * window.KM_TO_UNITS;
      const H = sys.altitudeKm * window.KM_TO_UNITS;

      const group = new THREE.Group();
      const groundY = this.getTerrainY(center.x, center.z);
      group.position.set(center.x, groundY, center.z);

      // 1. Полупрозрачная оболочка купола (честный масштаб R × H)
      const shellGeo = new THREE.SphereGeometry(1, 56, 28, 0, Math.PI * 2, 0, Math.PI / 2);
      const shellMat = new THREE.MeshBasicMaterial({
        color: sys.colorHex,
        transparent: true,
        opacity: 0.08,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      const shell = new THREE.Mesh(shellGeo, fadeDomeAtHorizon(shellMat));
      shell.scale.set(R, H, R);
      group.add(shell);

      // 2. Каркас купола (параллели и меридианы)
      const wireGeo = new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
      const wireMat = new THREE.MeshBasicMaterial({
        color: sys.colorHex,
        wireframe: true,
        transparent: true,
        opacity: 0.28,
        depthWrite: false
      });
      const wire = new THREE.Mesh(wireGeo, fadeDomeAtHorizon(wireMat));
      wire.scale.set(R, H, R);
      group.add(wire);

      // 3. Базовое кольцо ровно по рельефу земли/гор
      const ringPts = [];
      const ringLift = this.showTerrain3D ? 0.018 : 0.004;
      for (let i = 0; i <= 96; i++) {
        const a = (i / 96) * Math.PI * 2;
        const rx = Math.cos(a) * R;
        const rz = Math.sin(a) * R;
        const ty = this.getTerrainY(center.x + rx, center.z + rz);
        ringPts.push(new THREE.Vector3(rx, ty - groundY + ringLift, rz));
      }
      const ringGeo = new THREE.BufferGeometry().setFromPoints(ringPts);
      const ringMat = new THREE.LineBasicMaterial({
        color: sys.colorHex,
        transparent: true,
        opacity: 0.85
      });
      const baseRing = new THREE.Line(ringGeo, fadeLineInHaze(ringMat));
      group.add(baseRing);

      // 4. Компактная подпись над вершиной купола (максимальная высота)
      const label = makeLabelSprite(`${sys.name} · ${sys.altitudeKm} км`, sys.color);
      label.position.set(0, H + Math.max(1.2, H * 0.05), 0);
      group.add(label);
      this.domeLabels.push(label);

      this.scene.add(group);
      this.domeObjects[sys.id] = { group, shell, wire, baseRing, label, sys };
    }

    // Реалистичные 3D-модели всех пусковых установок ПВО + РЛС в центре Тель-Авива (и доп. батарей на карте)
    _buildBatteryModels() {
      this.batteryGroup = new THREE.Group();
      this.batteryObjects = {};

      this._batMaterials = {
        oliveMat: new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: this._makeMilitarySurfaceTexture(0x6b705c, 'armor'),
          roughness: 0.64,
          metalness: 0.24,
          transparent: true,
          opacity: 1
        }),
        sandMat: new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: this._makeMilitarySurfaceTexture(0xa39780, 'armor'),
          roughness: 0.60,
          metalness: 0.20,
          transparent: true,
          opacity: 1
        }),
        darkMat: new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: this._makeMilitarySurfaceTexture(0x222831, 'armor'),
          roughness: 0.46,
          metalness: 0.48,
          transparent: true,
          opacity: 1
        }),
        metalMat: new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: this._makeMilitarySurfaceTexture(0x64748b, 'armor'),
          roughness: 0.30,
          metalness: 0.74,
          transparent: true,
          opacity: 1
        }),
        whiteMat: new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: this._makeMilitarySurfaceTexture(0xe2e8f0, 'missile'),
          roughness: 0.34,
          metalness: 0.28,
          transparent: true,
          opacity: 1
        })
      };
      // Расставляем 4 базовые установки аккуратной симметричной дугой в центре Тель-Авива (уменьшено в 10× к реальному масштабу)
      const offsets = {
        'iron-dome': { x: -0.011, z: 0.0015 },
        'davids-sling': { x: -0.0036, z: -0.0015 },
        'arrow-2': { x: 0.0036, z: -0.0015 },
        'arrow-3': { x: 0.011, z: 0.0015 }
      };

      // Тактическая бетонная площадка базы ПВО под установками (в 10× компактнее, ближе к реальному размеру)
      const padGeo = new THREE.CircleGeometry(0.022, 48);
      padGeo.rotateX(-Math.PI / 2);
      const padMat = new THREE.MeshBasicMaterial({
        color: 0x0f172a,
        alphaMap: softPadAlphaMap(), // мягкий край с шумом, в ноль до края круга
        transparent: true,
        opacity: 0.62,
        depthWrite: false
      });
      const basePad = new THREE.Mesh(padGeo, padMat);
      basePad.position.set(0, 0.0002, 0);
      basePad.renderOrder = 16;
      basePad.visible = false;
      this.defaultBasePad = basePad;
      this.batteryGroup.add(basePad);

      this.systems.forEach((sys) => {
        const off = offsets[sys.id] || { x: 0, z: 0 };
        const wx = sys.centerXZ.x + off.x;
        const wz = sys.centerXZ.z + off.z;
        this._createBatteryUnit(sys, wx, wz, false);
      });

      this.scene.add(this.batteryGroup);
      this._syncBasePadVisibility();
    }

    // Модели машин в 10–20 м издалека меньше пикселя, но стоили видеокарте ~600 отдельных отрисовок за кадр.
    // Дальше 160 км (40 ед.) не рисуем; метки на карте от этого не зависят
    _hideTinyModels() {
      const cam = this.camera.position;
      let near = false;
      for (const id in this.batteryObjects) {
        const u = this.batteryObjects[id].children[0] || this.batteryObjects[id];
        if (cam.distanceTo(u.getWorldPosition(this._tmpModelPos || (this._tmpModelPos = new THREE.Vector3()))) < 40) {
          near = true;
          break;
        }
      }
      this.batteryGroup.visible = near;
      const lists = [this.mlrsLaunchers, ...Object.values(this.shahabLaunchers || {}), ...Object.values(this.padLaunchers || {})];
      for (const list of lists) for (const l of list || []) if (l.root) l.root.visible = cam.distanceTo(l.basePos) < 40;
    }

    // Первый пуск каждого типа собирал модель и шейдеры прямо в кадре и давал рывок. Готовим заранее, по одной за кадр:
    // модель на один кадр ставится перед камерой в исчезающе малом размере
    _prewarmModels() {
      if (this._warmMesh) {
        this.scene.remove(this._warmMesh);
        this._warmMesh = null;
      }
      const type = this._warmQueue.pop();
      if (type) { // сначала модели собираются, а их шейдеры уходят видеокарте
        const m = this._createVehicleMesh(type, 0xffffff);
        m.traverse((o) => (o.frustumCulled = false));
        m.scale.setScalar(1e-7);
        (this._warmModels = this._warmModels || []).push([m, this.shaderWarm.add(this.scene, this.camera, (fn) => m.traverse(fn))]);
        return;
      }
      const i = this._warmModels.findIndex(([, ready]) => ready() || this._warmLate());
      if (i < 0) return;
      const m = this._warmModels.splice(i, 1)[0][0];
      m.position.copy(this.camera.position).addScaledVector(this.camera.getWorldDirection(new THREE.Vector3()), 5);
      this.scene.add(m);
      this._warmMesh = m;
    }

    // Видеокарта так и не ответила, что шейдеры готовы: дальше ждать нечего, они дособираются при отрисовке
    _warmLate() { return performance.now() - this._firstDraw > 30000; }

    // Шейдеры всего скрытого (взрывы, ступени, эффекты) уходят видеокарте разом
    _warmBlasts() {
      const undo = this.spentStages && this.spentStages.fall && this.spentStages.fall.warm();
      this._blastsReady = this.shaderWarm.add(this.scene, this.camera, (fn) => this.scene.traverse(fn));
      if (undo) undo();
      this._buildWarmList();
      const tiles = this.shaderWarm.add(this._warmScene, this.camera, (fn) => this._warmList.forEach(fn)), rest = this._blastsReady;
      this._blastsReady = () => rest() && tiles();
    }

    // Первый кадр рисуется, когда готовы шейдеры того, что на нём видно. До этого меню и кнопки уже работают
    _firstFrameReady() {
      if (this._firstDraw) return true;
      const now = performance.now();
      if (!this._firstWait) {
        this._firstWait = this.shaderWarm.add(this.scene, this.camera, (fn) => this.scene.traverseVisible((o) => { if (o.layers.test(this.camera.layers)) fn(o); }));
        this._firstWaitAt = now;
      }
      if (!this._firstWait() && now - this._firstWaitAt < 15000) return false;
      this._firstDraw = now;
      return true;
    }

    // Шейдеры плиток карты собирались по 0,25–0,3 с прямо в игре: на старте, при первом спуске к земле и при первом
    // отдалении. Здесь все варианты собираются заранее, по одному за несколько кадров. Затем каждый скрытый эффект один раз
    // рисуется в крошечную картинку: видеокарта готовит его до боя, а не в миг первого удара
    _buildWarmList() {
      const list = (this._warmList = []), geo = new THREE.PlaneGeometry(1e-6, 1e-6), px = new THREE.DataTexture(new Uint8Array(4), 1, 1);
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(12), 3));
      px.needsUpdate = true;
      const tile = { z: 8, x: 0, y: 0 };
      for (const [sea, flat, map, am] of [['tint', false, 1, 0], ['cut', false, 1, 0], ['tint', true, 0, 1], ['tint', true, 1, 1]]) {
        const m = new THREE.MeshBasicMaterial({ vertexColors: !flat, transparent: true, opacity: 0, map: map ? px : null, alphaMap: am ? px : null, depthWrite: false });
        setupTileShader(m, sea, 0, tile, flat);
        list.push(new THREE.Mesh(geo, m)); // материалы остаются в памяти: пока они есть, шейдер не выгружается
      }
      // По одному объекту на шейдер с его текстурами: полторы тысячи одинаковых заготовок грелись больше 15 с
      const seen = new Set(), keys = new Set();
      const fresh = (m) => {
        const s = this.renderer.properties.get(m), tex = [];
        for (const k in s.uniforms) { const v = s.uniforms[k].value; if (v && v.isTexture) tex.push(v.uuid); }
        if (m.map) tex.push(m.map.uuid);
        const k = (s.currentProgram ? s.currentProgram.id : m.uuid) + tex.join();
        return !keys.has(k) && !!keys.add(k);
      };
      const walk = (o, hidden) => {
        const h = hidden || !o.visible || !o.layers.test(this.camera.layers), m = o.material, g = o.geometry;
        if (h && m && !Array.isArray(m) && !m.lights && (m.isShaderMaterial || m.isMeshBasicMaterial || m.isPointsMaterial || m.isLineBasicMaterial) && g && g.attributes.position && !seen.has(m)) {
          seen.add(m);
          const q = !fresh(m) ? null : o.isInstancedMesh ? new THREE.InstancedMesh(g, m, 1) : o.isPoints ? new THREE.Points(g, m) : o.isLineSegments ? new THREE.LineSegments(g, m) : o.isLine ? new THREE.Line(g, m) : o.isMesh ? new THREE.Mesh(g, m) : null;
          if (q && o.instanceColor) q.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(3), 3);
          if (q) list.push(q);
        }
        for (const c of o.children) walk(c, h);
      };
      walk(this.scene, false);
      this._warmLeft = list.length;
      this._warmScene = new THREE.Scene();
      this._warmScene.fog = this.scene.fog;
      this.scene.traverseVisible((o) => { if (o.isLight) this._warmScene.add(o.clone()); }); // число ламп входит в ключ шейдера
      this._warmTarget = new THREE.WebGLRenderTarget(4, 4);
      this._warmTarget.texture.encoding = this.renderer.outputEncoding;
    }

    _warmDraws() {
      this._warmTick = (this._warmTick || 0) + 1;
      if (this._warmTick % 3) return;
      const done = this._warmList.length - this._warmLeft, n = done < 4 ? 1 : 4, was = this.renderer.getRenderTarget();
      const part = this._warmList.slice(done, done + n);
      this._warmLeft -= part.length;
      this.renderer.setRenderTarget(this._warmTarget);
      try {
        for (const q of part) {
          q.frustumCulled = false;
          this._warmScene.add(q);
          // заготовка необязательна: если объект ещё не готов к отрисовке, он просто соберётся в игре, как раньше
          try { this.renderer.render(this._warmScene, this.camera); } catch (err) { console.info('warm: пропущен', q.type, q.material.type, Object.keys(q.geometry.attributes).join(), err.message); }
          this._warmScene.remove(q);
        }
      } finally {
        this.renderer.setRenderTarget(was); // игра всегда возвращается на экран
      }
      if (!this._warmLeft && this.blastView) this.blastView.warm();
      if (!this._warmLeft) { this._warmTarget.dispose(); this._warmTarget = null; this._warmList.length = 4; }
    }

    _syncBasePadVisibility() {
      const hasAny = this.systems.length > 0;
      if (this.rangeRingsGroup) {
        this.rangeRingsGroup.visible = this.showDomes && hasAny;
      }
      const hasTelAviv = this.systems.some(
        (s) => s.centerLatLon && Math.hypot(s.centerLatLon[0] - 32.085, s.centerLatLon[1] - 34.781) < 0.04
      );
      if (this.defaultBasePad) this.defaultBasePad.visible = hasTelAviv;
    }

    _makeBatteryBasePlatform(w, l) {
      const { darkMat, metalMat } = this._batMaterials;
      const g = new THREE.Group();
      const pad = new THREE.Mesh(new THREE.BoxGeometry(w, 0.25, l), darkMat);
      pad.position.y = 0.125;
      g.add(pad);
      const legGeo = new THREE.BoxGeometry(0.28, 0.35, 0.28);
      [
        [-w * 0.56, -l * 0.45],
        [w * 0.56, -l * 0.45],
        [-w * 0.56, l * 0.45],
        [w * 0.56, l * 0.45]
      ].forEach(([lx, lz]) => {
        const leg = new THREE.Mesh(legGeo, metalMat);
        leg.position.set(lx, 0.18, lz);
        g.add(leg);
      });
      return g;
    }

    _createBatteryUnit(sys, wx, wz, withLocalPad = false) {
      const { oliveMat, darkMat, whiteMat } = this._batMaterials;
      const sid = sys.typeId || sys.id;
      // Установки в натуральную величину, ракета выходит из своего ствола: «Хец» — труба 0,73 × 6,8 м,
      // «Железный купол» — контейнер 0,37 × 3,5 м («Тамир» 3 м), «Праща Давида» — 0,5 × 4,8 м («Станнер» 4,6 м)
      const scale = { 'arrow-2': ARROW_UNIT_SCALE, 'arrow-3': ARROW_UNIT_SCALE, 'iron-dome': 0.00026, 'davids-sling': 0.00028 }[sid] || 0.0012;

      const groundY = this.getTerrainY(wx, wz);
      sys.launcherPos = new THREE.Vector3(wx, groundY + 0.004, wz);

      const wrapper = new THREE.Group();
      wrapper.position.y = groundY + 0.00002; // стоит на земле, а не висит в 8 м над ней (карту под ней опускает PAD_SLOTS)
      if (withLocalPad) {
        const localPadGeo = new THREE.CircleGeometry(scale < 0.001 ? scale * 12 : 0.0085, 32);
        localPadGeo.rotateX(-Math.PI / 2);
        const localPad = new THREE.Mesh(
          localPadGeo,
          new THREE.MeshBasicMaterial({
            color: 0x0f172a,
            alphaMap: softPadAlphaMap(), // мягкий край с шумом, в ноль до края круга
            transparent: true,
            opacity: 0.62,
            depthWrite: false
          })
        );
        localPad.position.set(wx, 0.00004, wz);
        localPad.renderOrder = 16;
        wrapper.add(localPad);
      }

      const unit = new THREE.Group();
      unit.position.set(wx, 0, wz);
      unit.scale.setScalar(scale);

      if (sid === 'iron-beam') {
        sys.launchDir = new THREE.Vector3(0, 1, 0);
      } else if (sid === 'iron-dome') {
        sys.launchDir = new THREE.Vector3(0, 0.94, 0.34).normalize(); // Крутой наклон ~70° как на реальном фото
      } else {
        sys.launchDir = new THREE.Vector3(0, 1, 0); // Строго вертикальный старт и разгон вверх
      }

      const accentMat = new THREE.MeshLambertMaterial({ color: sys.colorHex, transparent: true, opacity: 1 });

      if (sid === 'iron-beam') {
        const idfTan = new THREE.MeshStandardMaterial({ color: 0xffffff, map: this._makeMilitarySurfaceTexture(0xa89d7a, 'armor'), roughness: 0.62, metalness: 0.22, transparent: true, opacity: 1 });
        const idfDarkTan = new THREE.MeshStandardMaterial({ color: 0xffffff, map: this._makeMilitarySurfaceTexture(0x7c7356, 'armor'), roughness: 0.66, metalness: 0.24, transparent: true, opacity: 1 });
        const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.24, metalness: 0.84, transparent: true, opacity: 1 });

        unit.add(this._makeBatteryBasePlatform(2.8, 4.6));
        const container = new THREE.Mesh(new THREE.BoxGeometry(2.35, 1.55, 3.85), idfTan);
        container.position.set(0, 1.04, 0);
        unit.add(container);

        [-1.18, 1.18].forEach((rx) => {
          const louver = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.95, 1.35), darkMat);
          louver.position.set(rx, 1.05, -0.85);
          unit.add(louver);
        });

        const cooler = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.85, 1.25), idfDarkTan);
        cooler.position.set(0, 2.2, -1.15);
        unit.add(cooler);
        const fan1 = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.08, 14), darkMat);
        fan1.position.set(-0.5, 2.65, -1.15);
        const fan2 = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.08, 14), darkMat);
        fan2.position.set(0.5, 2.65, -1.15);
        unit.add(fan1, fan2);

        const baseRing = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.72, 0.35, 16), idfDarkTan);
        baseRing.position.set(0, 1.98, 0.75);
        unit.add(baseRing);
        [-0.48, 0.48].forEach((yx) => {
          const yoke = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.85, 0.32), chromeMat);
          yoke.position.set(yx, 2.48, 0.75);
          unit.add(yoke);
        });
        const turret = new THREE.Mesh(new THREE.SphereGeometry(0.54, 18, 14), whiteMat);
        turret.position.set(0, 2.68, 0.75);
        unit.add(turret);
        const shroud = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.28, 16), darkMat);
        shroud.rotation.x = Math.PI / 2;
        shroud.position.set(0, 2.72, 1.25);
        unit.add(shroud);
        const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.1, 16), accentMat);
        lens.rotation.x = Math.PI / 2;
        lens.position.set(0, 2.72, 1.38);
        unit.add(lens);

        sys.launcherPos.set(wx, 2.72 * scale, wz + 1.4 * scale);
      } else if (sid === 'iron-dome') {
          // Прецизионная 3D-модель пусковой установки «Железный купол» (MFCR) по фото-референсу
          const idfTan = new THREE.MeshStandardMaterial({ color: 0xffffff, map: this._makeMilitarySurfaceTexture(0xa89d7a, 'armor'), roughness: 0.62, metalness: 0.22, transparent: true, opacity: 1 });
          const idfDarkTan = new THREE.MeshStandardMaterial({ color: 0xffffff, map: this._makeMilitarySurfaceTexture(0x7c7356, 'armor'), roughness: 0.66, metalness: 0.24, transparent: true, opacity: 1 });
          const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.24, metalness: 0.84, transparent: true, opacity: 1 });
          const redBeaconMat = new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 1 });
          const amberBeaconMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 1 });

          // 1. Открытая рамная станина из продольных и поперечных балок + 4 винтовые опоры
          [-1.05, 1.05].forEach((bx) => {
            const beam = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.24, 4.9), idfTan);
            beam.position.set(bx, 0.34, 0);
            unit.add(beam);
          });
          [-2.3, -1.1, 0.2, 1.5, 2.35].forEach((bz) => {
            const cross = new THREE.Mesh(new THREE.BoxGeometry(2.25, 0.2, 0.16), idfDarkTan);
            cross.position.set(0, 0.32, bz);
            unit.add(cross);
          });
          // 4 выносных домкрата с круглыми опорными пятами
          [
            [-1.12, -2.15],
            [1.12, -2.15],
            [-1.12, 1.85],
            [1.12, 1.85]
          ].forEach(([jx, jz]) => {
            const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.45, 8), chromeMat);
            leg.position.set(jx, 0.22, jz);
            unit.add(leg);
            const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.06, 10), darkMat);
            foot.position.set(jx, 0.03, jz);
            unit.add(foot);
          });

          // Задняя выносная ферменная опора-упор (справа на фото)
          [-0.75, 0.75].forEach((rx) => {
            const rearArm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.14, 1.25), idfTan);
            rearArm.position.set(rx, 0.65, 2.75);
            rearArm.rotation.x = -0.35;
            unit.add(rearArm);
            const rearJack = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.95, 0.16), idfDarkTan);
            rearJack.position.set(rx, 0.48, 3.25);
            unit.add(rearJack);
          });

          // 2. Передняя башня электроники, генератора и шкафов управления (слева на фото)
          const mainCab = new THREE.Mesh(new THREE.BoxGeometry(1.45, 1.95, 1.05), idfTan);
          mainCab.position.set(0, 1.42, -1.65);
          unit.add(mainCab);
          // Верхний блок охлаждения с жалюзи
          const topVent = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.48, 0.85), idfDarkTan);
          topVent.position.set(0, 2.55, -1.72);
          unit.add(topVent);
          // Боковые и передние ящики управления
          const lowBox = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.78, 0.68), idfTan);
          lowBox.position.set(0, 0.84, -2.22);
          unit.add(lowBox);
          const midShield = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.95, 0.78), idfTan);
          midShield.position.set(0, 0.92, -0.78);
          unit.add(midShield);
          // Чёрный технический отсек гидравлики/кабелей между башней и кассетой
          const techBay = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.85, 0.55), darkMat);
          techBay.position.set(0, 0.88, -0.2);
          unit.add(techBay);

          // Стойка с красным и янтарным сигнальными маячками (точно как на фото!)
          const beaconArm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, 0.95), idfTan);
          beaconArm.position.set(0, 2.38, -0.82);
          unit.add(beaconArm);
          const beaconPost = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.45, 0.1), idfTan);
          beaconPost.position.set(0, 2.62, -0.45);
          unit.add(beaconPost);
          const beaconBar = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.08, 0.14), idfDarkTan);
          beaconBar.position.set(0, 2.86, -0.45);
          unit.add(beaconBar);
          const redLight = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.16, 10), redBeaconMat);
          redLight.position.set(-0.2, 2.98, -0.45);
          const amberLight = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.16, 10), amberBeaconMat);
          amberLight.position.set(0.12, 2.98, -0.45);
          unit.add(redLight, amberLight);

          // 3. Пакет из 20 ОТДЕЛЬНЫХ прямоугольных пусковых контейнеров (5×4) под крутым углом ~70°
          const podGroup = new THREE.Group();
          podGroup.position.set(0, 2.55, 1.05);
          podGroup.rotation.x = 0.34;

          const canisterGeo = new THREE.BoxGeometry(0.36, 3.35, 0.36);
          const capGeo = new THREE.BoxGeometry(0.35, 0.1, 0.35);
          sys.canisterLocalMuzzles = [];
          sys.nextCanisterIdx = 0;
          sys.tubeLids = [];
          for (let row = 0; row < 4; row++) {
            for (let col = -2; col <= 2; col++) {
              const cx = col * 0.41;
              const cz = -0.615 + row * 0.41;
              const canister = new THREE.Mesh(canisterGeo, idfTan);
              canister.position.set(cx, 0, cz);
              podGroup.add(canister);

              // Тёмная верхняя крышка контейнера
              const cap = new THREE.Mesh(capGeo, darkMat);
              cap.position.set(cx, 1.72, cz);
              podGroup.add(cap);
              sys.tubeLids.push(cap);

              sys.canisterLocalMuzzles.push(new THREE.Vector3(cx, 0, cz)); // старт изнутри контейнера
            }
          }
          // Открытый ствол под крышкой: один вызов отрисовки на весь пакет
          const bores = new THREE.InstancedMesh(new THREE.BoxGeometry(0.31, 0.02, 0.31), new THREE.MeshBasicMaterial({ color: 0x07090c }), sys.tubeLids.length);
          sys.tubeLids.forEach((l, i) => bores.setMatrixAt(i, new THREE.Matrix4().makeTranslation(l.position.x, 1.685, l.position.z)));
          bores.frustumCulled = false;
          podGroup.add(bores);
          sys.podGroup = podGroup;
          sys.unitGroup = unit;

          // 3 силовых пояса-стяжки вокруг блока из 20 контейнеров
          [-1.38, -0.05, 1.38].forEach((ry) => {
            const band = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.18, 1.84), idfDarkTan);
            band.position.y = ry;
            podGroup.add(band);
          });

          // Силовая задняя рама-люлька и нижний газоотбойник
          const cradleL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.6, 0.16), idfDarkTan);
          cradleL.position.set(-0.98, -0.4, -0.96);
          const cradleR = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.6, 0.16), idfDarkTan);
          cradleR.position.set(0.98, -0.4, -0.96);
          const blastPlate = new THREE.Mesh(new THREE.BoxGeometry(2.22, 0.14, 1.82), darkMat);
          blastPlate.position.y = -1.72;
          podGroup.add(cradleL, cradleR, blastPlate);

          unit.add(podGroup);

          // 4. Двойные хромированные гидроцилиндры подъёма кассеты
          [-0.82, 0.82].forEach((hx) => {
            const cylOuter = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 1.35, 10), idfDarkTan);
            cylOuter.position.set(hx, 1.05, 0.15);
            cylOuter.rotation.x = 0.42;
            unit.add(cylOuter);

            const cylRod = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.55, 10), chromeMat);
            cylRod.position.set(hx, 1.68, 0.44);
            cylRod.rotation.x = 0.42;
            unit.add(cylRod);
          });

          // 5. Высокая тонкая серебристая антенная мачта со спиральным кабелем и головкой сверху
          const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.045, 2.75, 10), chromeMat);
          mast.position.set(0, 5.2, 1.25);
          unit.add(mast);

          // Витки кабеля вокруг мачты (как на фото)
          const coilPts = [];
          for (let i = 0; i <= 28; i++) {
            const f = i / 28;
            const ang = f * Math.PI * 8;
            coilPts.push(new THREE.Vector3(Math.cos(ang) * 0.11, 3.9 + f * 2.4, 1.25 + Math.sin(ang) * 0.11));
          }
          const coilLine = new THREE.Line(
            new THREE.BufferGeometry().setFromPoints(coilPts),
            new THREE.LineBasicMaterial({ color: 0x1e293b })
          );
          unit.add(coilLine);

          const antHead = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.42, 0.14), chromeMat);
          antHead.position.set(0.08, 6.55, 1.25);
          antHead.rotation.y = 0.35;
          unit.add(antHead);

          // Точная позиция выхода ракет из верхнего среза 20-контейнерного блока
          sys.launcherPos.set(wx, 4.15 * scale, wz + 1.62 * scale);
        } else if (sid === 'davids-sling') {
          // Детализированная «Праща Давида»: тяжёлый полуприцеп с колёсами, генератором, 12 отдельными контейнерами (4×3)
          const idfTan = new THREE.MeshStandardMaterial({ color: 0xffffff, map: this._makeMilitarySurfaceTexture(0xa89d7a, 'armor'), roughness: 0.62, metalness: 0.22, transparent: true, opacity: 1 });
          const idfDarkTan = new THREE.MeshStandardMaterial({ color: 0xffffff, map: this._makeMilitarySurfaceTexture(0x7c7356, 'armor'), roughness: 0.66, metalness: 0.24, transparent: true, opacity: 1 });
          const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.24, metalness: 0.84, transparent: true, opacity: 1 });

          // Рама полуприцепа + 4 задних колеса + аутригеры
          [-1.12, 1.12].forEach((bx) => {
            const beam = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.28, 5.4), idfTan);
            beam.position.set(bx, 0.52, 0);
            unit.add(beam);
          });
          const wheelGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.3, 14);
          wheelGeo.rotateZ(Math.PI / 2);
          [
            [-1.32, 0.65],
            [1.32, 0.65],
            [-1.32, 1.7],
            [1.32, 1.7]
          ].forEach(([wx2, wz2]) => {
            const w = new THREE.Mesh(wheelGeo, darkMat);
            w.position.set(wx2, 0.45, wz2);
            unit.add(w);
          });
          [
            [-1.35, -2.35],
            [1.35, -2.35],
            [-1.35, 2.35],
            [1.35, 2.35]
          ].forEach(([jx, jz]) => {
            const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.6, 8), chromeMat);
            leg.position.set(jx, 0.3, jz);
            unit.add(leg);
          });

          // Передний силовой шкаф управления и связи
          const cab = new THREE.Mesh(new THREE.BoxGeometry(2.15, 1.35, 1.45), idfTan);
          cab.position.set(0, 1.3, 1.85);
          unit.add(cab);
          const cabVent = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.45, 0.9), idfDarkTan);
          cabVent.position.set(0, 2.15, 1.85);
          unit.add(cabVent);

          // 12 ОТДЕЛЬНЫХ прямоугольных контейнеров (4×3) с синими полосами сверху и снизу (как на фото 2!)
          const blueBandMat = new THREE.MeshLambertMaterial({ color: 0x1d4ed8, transparent: true, opacity: 1 });
          const pack = new THREE.Group();
          pack.position.set(0, 2.7, -0.65);

          const canGeo = new THREE.BoxGeometry(0.45, 4.3, 0.45);
          const capGeo = new THREE.BoxGeometry(0.44, 0.12, 0.44);
          const blueStripeGeo = new THREE.BoxGeometry(0.47, 0.22, 0.47);
          sys.canisterLocalMuzzles = [];
          sys.nextCanisterIdx = 0;
          sys.tubeLids = [];
          for (let c = 0; c < 4; c++) {
            for (let r = 0; r < 3; r++) {
              const cx = -0.765 + c * 0.51;
              const cz = -0.51 + r * 0.51;
              const can = new THREE.Mesh(canGeo, idfTan);
              can.position.set(cx, 0, cz);
              pack.add(can);
              const cap = new THREE.Mesh(capGeo, darkMat);
              cap.position.set(cx, 2.2, cz);
              pack.add(cap);
              sys.tubeLids.push(cap);
              // Фирменные синие полосы вверху и внизу каждого контейнера
              [1.75, -1.75].forEach((by) => {
                const bs = new THREE.Mesh(blueStripeGeo, blueBandMat);
                bs.position.set(cx, by, cz);
                pack.add(bs);
              });
              // Индивидуальное дуло каждого из 12 контейнеров «Пращи Давида»
              sys.canisterLocalMuzzles.push(new THREE.Vector3(cx, 0, cz)); // старт изнутри контейнера
            }
          }
          // Открытый ствол под крышкой: один вызов отрисовки на весь пакет
          const bores = new THREE.InstancedMesh(new THREE.BoxGeometry(0.39, 0.02, 0.39), new THREE.MeshBasicMaterial({ color: 0x07090c }), sys.tubeLids.length);
          sys.tubeLids.forEach((l, i) => bores.setMatrixAt(i, new THREE.Matrix4().makeTranslation(l.position.x, 2.16, l.position.z)));
          bores.frustumCulled = false;
          pack.add(bores);
          sys.podGroup = pack;
          sys.unitGroup = unit;
          // 3 силовых пояса-стяжки
          [-1.2, 0.1, 1.35].forEach((ry) => {
            const band = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.18, 1.72), idfDarkTan);
            band.position.y = ry;
            pack.add(band);
          });
          unit.add(pack);

          // Двойные хромированные гидроцилиндры подъёма
          [-0.95, 0.95].forEach((hx) => {
            const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.1, 10), chromeMat);
            rod.position.set(hx, 1.55, 0.55);
            rod.rotation.x = -0.35;
            unit.add(rod);
          });

          // Антенная мачта связи
          const dsMast = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 2.4, 8), chromeMat);
          dsMast.position.set(1.15, 5.1, -0.65);
          unit.add(dsMast);

          sys.launcherPos.set(wx, 4.95 * scale, wz - 0.65 * scale);
        } else if (sid === 'arrow-2' || sid === 'arrow-3') {
          // Единая 6-ствольная пусковая установка Arrow-2 / Arrow-3 (v5 — боевой облик ВВС Израиля, борт 122)
          const A = this._getArrowLauncherAssets();
          const TUBE_H = 6.50;
          const TUBE_R = 0.35;
          const RIB_YS = [-2.68, -2.02, -1.24, -0.44, 0.38, 1.16, 1.94, 2.66];
          const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
          const UP = V3(0, 1, 0);

          const makeBatch = () => {
            const map = new Map();
            const put = (geo, mat, pos, dir) => {
              const g = geo.index ? geo.toNonIndexed() : geo;
              if (dir) g.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir)));
              if (pos) g.translate(pos.x, pos.y, pos.z);
              if (!map.has(mat)) map.set(mat, []);
              map.get(mat).push(g);
            };
            const box = (w, h, d, x, y, z, mat, rx = 0, ry = 0, rz = 0) => {
              const g = new THREE.BoxGeometry(w, h, d);
              if (rx) g.rotateX(rx);
              if (ry) g.rotateY(ry);
              if (rz) g.rotateZ(rz);
              put(g, mat, V3(x, y, z));
            };
            const cyl = (rt, rb, h, x, y, z, mat, seg = 16, rx = 0, rz = 0) => {
              const g = new THREE.CylinderGeometry(rt, rb, h, seg);
              if (rx) g.rotateX(rx);
              if (rz) g.rotateZ(rz);
              put(g, mat, V3(x, y, z));
            };
            const rod = (a, b, r, mat, seg = 10) =>
              put(new THREE.CylinderGeometry(r, r, a.distanceTo(b), seg), mat, a.clone().add(b).multiplyScalar(0.5), b.clone().sub(a).normalize());
            const beam = (a, b, w, d, mat) => {
              const g = new THREE.BoxGeometry(w, a.distanceTo(b), d);
              put(g, mat, a.clone().add(b).multiplyScalar(0.5), b.clone().sub(a).normalize());
            };
            const flush = (parent) => {
              for (const [mat, list] of map) {
                const geo = new THREE.BufferGeometry();
                for (const name of ['position', 'normal', 'uv']) {
                  const size = name === 'uv' ? 2 : 3;
                  const total = list.reduce((n, g) => n + g.attributes[name].count, 0);
                  const arr = new Float32Array(total * size);
                  let o = 0;
                  for (const g of list) {
                    arr.set(g.attributes[name].array, o);
                    o += g.attributes[name].array.length;
                  }
                  geo.setAttribute(name, new THREE.BufferAttribute(arr, size));
                }
                parent.add(new THREE.Mesh(geo, mat));
              }
              map.clear();
            };
            return { put, box, cyl, rod, beam, flush };
          };

          const bt = makeBatch();

          // 1. Тяжёлый полуприцеп-гусёк (шасси, I-балки, боковые шкафы с жалюзи, оливковый брезент, 2 оси с 10-болтовыми дисками)
          for (const sx of [-1.10, 1.10]) {
            bt.box(0.18, 0.36, 5.10, sx, 0.90, -0.35, A.sandLightM);
            bt.box(0.28, 0.065, 5.12, sx, 1.09, -0.35, A.sandDarkM);
            bt.box(0.28, 0.065, 5.12, sx, 0.71, -0.35, A.sandDarkM);
            for (const gz of [-2.45, -1.65, -0.75, 0.05, 0.65, 1.25, 1.85]) bt.box(0.27, 0.32, 0.05, sx, 0.90, gz, A.sandDarkM);
            for (const lz of [-2.35, -0.10, 0.95, 1.95]) bt.box(0.03, 0.06, 0.12, sx + Math.sign(sx) * 0.145, 0.90, lz, A.amberLightM);
            for (const tz of [0.10, 1.55]) bt.cyl(0.045, 0.045, 0.06, sx + Math.sign(sx) * 0.14, 0.78, tz, A.gunmetalM, 10, 0, Math.PI / 2);
          }
          for (const cz of [-2.82, -2.05, -1.10, -0.35, 0.45, 1.25, 2.05]) bt.box(2.42, 0.24, 0.20, 0, 0.90, cz, A.sandDarkM);
          bt.box(2.30, 0.08, 2.55, 0, 1.07, 0.85, A.sandLightM);

          for (const sx of [-1.02, 1.02]) {
            bt.box(0.46, 0.56, 1.12, sx, 1.38, 1.28, A.sandLightM);
            bt.box(0.50, 0.06, 1.16, sx, 1.67, 1.28, A.sandDarkM);
            const door = new THREE.Mesh(new THREE.PlaneGeometry(1.06, 0.50), A.cabinetM);
            door.position.set(sx + Math.sign(sx) * 0.236, 1.38, 1.28);
            door.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
            unit.add(door);
            bt.cyl(0.11, 0.11, 0.85, sx * 0.65, 0.62, 0.85, A.darkSteelM, 12, Math.PI / 2, 0);
          }
          bt.box(1.16, 0.68, 1.14, 0, 1.44, 1.30, A.oliveTarpM);
          for (const sz of [0.92, 1.30, 1.68]) {
            bt.box(1.20, 0.70, 0.05, 0, 1.44, sz, A.darkSteelM);
            bt.box(1.23, 0.08, 0.07, 0, 1.44, sz, A.gunmetalM);
          }
          bt.box(0.44, 0.66, 0.54, 1.14, 1.38, 2.04, A.darkSteelM);
          bt.box(0.05, 0.52, 0.42, 1.37, 1.38, 2.04, A.gunmetalM);

          for (const az of [-2.08, -1.04]) {
            bt.cyl(0.085, 0.085, 2.34, 0, 0.48, az, A.darkSteelM, 14, 0, Math.PI / 2);
            for (const sx of [-1.02, 1.02]) bt.box(0.18, 0.36, 0.32, sx, 0.68, az, A.darkSteelM);
            if (az === -2.08) for (const sx of [-1.02, 1.02]) bt.box(0.12, 0.14, 1.12, sx, 0.54, -1.56, A.gunmetalM);
            for (const side of [-1, 1]) {
              for (const offset of [0.95, 1.25]) {
                const wx2 = side * offset;
                bt.cyl(0.48, 0.48, 0.24, wx2, 0.48, az, A.tireM, 24, 0, Math.PI / 2);
                bt.cyl(0.285, 0.285, 0.256, wx2, 0.48, az, A.sandLightM, 20, 0, Math.PI / 2);
                bt.cyl(0.21, 0.21, 0.264, wx2, 0.48, az, A.sandDarkM, 18, 0, Math.PI / 2);
                bt.cyl(0.135, 0.135, 0.282, wx2, 0.48, az, A.darkSteelM, 14, 0, Math.PI / 2);
                if (offset > 1.1) {
                  const nutX = wx2 + side * 0.142;
                  for (let n = 0; n < 10; n++) {
                    const ang = (n / 10) * Math.PI * 2;
                    bt.cyl(0.016, 0.016, 0.026, nutX, 0.48 + Math.sin(ang) * 0.17, az + Math.cos(ang) * 0.17, A.gunmetalM, 6, 0, Math.PI / 2);
                  }
                }
              }
            }
          }
          for (const sx of [-1.10, 1.10]) bt.box(0.56, 0.44, 0.035, sx, 0.52, -2.62, A.darkSteelM);
          bt.box(2.58, 0.22, 0.18, 0, 0.88, -2.92, A.sandLightM);
          for (const lx of [-1.05, 1.05]) {
            bt.box(0.22, 0.10, 0.05, lx, 0.88, -3.02, A.redLightM);
            bt.box(0.10, 0.10, 0.05, lx - Math.sign(lx) * 0.18, 0.88, -3.02, A.amberLightM);
          }
          bt.box(1.90, 0.62, 0.44, 0, 1.40, -2.86, A.sandLightM);
          bt.box(1.70, 0.42, 0.06, 0, 1.40, -3.09, A.gunmetalM);

          // Открытая газоотбойная коробка с бортом «122» и V-скатом
          bt.box(2.56, 0.14, 2.26, 0, 1.14, -1.62, A.sandLightM);
          bt.box(2.56, 0.18, 2.26, 0, 2.02, -1.62, A.sandLightM);
          for (const cx of [-1.20, 1.20]) for (const cz of [-2.68, -0.56]) bt.box(0.18, 0.90, 0.18, cx, 1.58, cz, A.sandLightM);
          for (const sx of [-1.24, 1.24]) {
            bt.box(0.10, 0.78, 0.64, sx, 1.38, -0.22, A.sandLightM);
            const numPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.58), A.unitNumM);
            numPlate.position.set(sx + Math.sign(sx) * 0.056, 1.34, -0.22);
            numPlate.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
            unit.add(numPlate);
          }
          bt.box(2.22, 0.08, 2.02, 0, 1.22, -1.62, A.darkSteelM);
          bt.box(2.22, 0.78, 0.08, 0, 1.58, -2.62, A.darkSteelM);
          bt.box(2.22, 0.78, 0.08, 0, 1.58, -0.62, A.darkSteelM);
          bt.box(1.02, 0.07, 1.94, -0.46, 1.44, -1.62, A.gunmetalM, 0, 0, 0.44);
          bt.box(1.02, 0.07, 1.94, 0.46, 1.44, -1.62, A.gunmetalM, 0, 0, -0.44);
          for (const rz of [-2.25, -1.62, -0.98]) {
            bt.box(1.04, 0.09, 0.05, -0.46, 1.45, rz, A.darkSteelM, 0, 0, 0.44);
            bt.box(1.04, 0.09, 0.05, 0.46, 1.45, rz, A.darkSteelM, 0, 0, -0.44);
          }

          // 4 гидравлические опоры-аутригеры
          for (const [ox, oz] of [[-1.38, -2.82], [1.38, -2.82], [-1.24, 2.18], [1.24, 2.18]]) {
            bt.box(0.26, 0.96, 0.26, ox, 0.80, oz, A.sandLightM);
            bt.box(0.30, 0.08, 0.30, ox, 1.26, oz, A.sandDarkM);
            bt.cyl(0.085, 0.085, 0.52, ox, 0.28, oz, A.chromeM, 12);
            bt.cyl(0.15, 0.32, 0.16, ox, 0.09, oz, A.sandLightM, 12);
            bt.box(0.48, 0.04, 0.48, ox, 0.02, oz, A.darkSteelM);
          }

          // Поднятая передняя площадка гуська (табличка 286-753-3, генератор, 2 запаски, лестница, Т-мачта с 2 камерами)
          for (const sx of [-1.08, 1.08]) {
            bt.beam(V3(sx, 0.90, 1.98), V3(sx, 1.62, 2.42), 0.22, 0.28, A.sandLightM);
            bt.box(0.22, 0.28, 2.14, sx, 1.58, 3.38, A.sandLightM);
            const plate = new THREE.Mesh(new THREE.PlaneGeometry(1.10, 0.26), A.serialPlateM);
            plate.position.set(sx + Math.sign(sx) * 0.116, 1.58, 3.62);
            plate.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
            unit.add(plate);
          }
          bt.box(2.46, 0.12, 2.24, 0, 1.70, 3.36, A.sandLightM);
          bt.box(1.40, 0.10, 0.90, 0, 1.38, 3.72, A.darkSteelM);
          bt.cyl(0.06, 0.06, 0.18, 0, 1.26, 3.72, A.gunmetalM, 10);

          bt.box(1.18, 1.04, 1.42, 0.50, 2.26, 3.48, A.sandLightM);
          bt.box(1.24, 0.09, 1.48, 0.50, 2.81, 3.48, A.sandDarkM);
          const genDoor = new THREE.Mesh(new THREE.PlaneGeometry(1.34, 0.90), A.cabinetM);
          genDoor.position.set(1.096, 2.26, 3.48);
          genDoor.rotation.y = Math.PI / 2;
          unit.add(genDoor);
          bt.cyl(0.045, 0.045, 0.55, 0.85, 3.04, 3.95, A.darkSteelM, 10);

          bt.box(0.10, 0.72, 1.56, -0.60, 2.16, 3.48, A.sandDarkM);
          for (const sz of [3.08, 3.88]) {
            bt.cyl(0.38, 0.38, 0.22, -0.78, 2.20, sz, A.tireM, 20, 0, Math.PI / 2);
            bt.cyl(0.22, 0.22, 0.236, -0.78, 2.20, sz, A.sandLightM, 16, 0, Math.PI / 2);
            bt.cyl(0.10, 0.10, 0.255, -0.78, 2.20, sz, A.darkSteelM, 12, 0, Math.PI / 2);
          }
          bt.box(0.06, 0.06, 1.48, -0.93, 2.20, 3.48, A.darkSteelM);

          const posts = [[-1.20, 2.30], [-1.20, 3.00], [-1.20, 4.42], [1.20, 2.30], [1.20, 3.36], [1.20, 4.42], [0, 4.42]];
          posts.forEach(([px, pz]) => bt.cyl(0.026, 0.026, 1.04, px, 2.22, pz, A.sandLightM, 8));
          for (const ry of [2.72, 2.26]) {
            bt.rod(V3(-1.20, ry, 3.00), V3(-1.20, ry, 4.42), 0.022, A.sandLightM, 8);
            bt.rod(V3(-1.20, ry, 2.30), V3(-1.20, ry, 2.48), 0.022, A.sandLightM, 8);
            bt.rod(V3(1.20, ry, 2.30), V3(1.20, ry, 4.42), 0.022, A.sandLightM, 8);
            bt.rod(V3(-1.20, ry, 4.42), V3(1.20, ry, 4.42), 0.022, A.sandLightM, 8);
          }
          bt.box(2.44, 0.12, 0.04, 0, 1.80, 4.44, A.sandDarkM);
          bt.box(0.04, 0.12, 2.14, 1.21, 1.80, 3.36, A.sandDarkM);

          bt.beam(V3(-1.20, 1.70, 2.48), V3(-1.90, 0.04, 2.48), 0.04, 0.10, A.sandLightM);
          bt.beam(V3(-1.20, 1.70, 2.98), V3(-1.90, 0.04, 2.98), 0.04, 0.10, A.sandLightM);
          bt.cyl(0.022, 0.022, 1.02, -1.20, 2.21, 2.48, A.sandLightM, 8);
          bt.rod(V3(-1.20, 2.72, 2.48), V3(-1.90, 0.86, 2.48), 0.022, A.sandLightM, 8);
          bt.rod(V3(-1.20, 2.72, 2.98), V3(-1.90, 0.86, 2.98), 0.022, A.sandLightM, 8);
          bt.rod(V3(-1.90, 0.04, 2.48), V3(-1.90, 0.86, 2.48), 0.022, A.sandLightM, 8);
          bt.rod(V3(-1.90, 0.04, 2.98), V3(-1.90, 0.86, 2.98), 0.022, A.sandLightM, 8);
          for (let s = 1; s <= 6; s++) {
            const t = s / 7;
            bt.box(0.16, 0.03, 0.48, -1.20 - t * 0.70, 1.70 - t * 1.66, 2.73, A.sandDarkM);
          }
          bt.cyl(0.03, 0.04, 1.15, -1.04, 3.16, 4.32, A.sandLightM, 8);
          bt.box(0.56, 0.05, 0.05, -1.04, 3.74, 4.32, A.darkSteelM);
          for (const cx of [-1.26, -0.82]) {
            bt.box(0.16, 0.14, 0.22, cx, 3.84, 4.32, A.darkSteelM);
            bt.cyl(0.045, 0.045, 0.04, cx, 3.84, 4.44, A.chromeM, 10, Math.PI / 2, 0);
          }

          // 2. Блок из 6 вертикальных ТПК (3×2) с маркировками IAI / Homa / IAF / MLM и песчаными силовыми опорами (БЕЗ синей балки!)
          const tubes = new THREE.Group();
          const tubesBaseY = 2.10;
          tubes.position.set(0, tubesBaseY + TUBE_H * 0.5, -1.62);
          const bp = makeBatch();
          const spacingX = TUBE_R * 2.34;
          const spacingZ = TUBE_R * 2.36;
          sys.canisterLocalMuzzles = [];
          sys.nextCanisterIdx = 0;
          sys.tubeLids = []; // крышка вылетает при пуске, под ней тёмный ствол

          let sIdx = 0;
          for (let c = -1; c <= 1; c++) {
            for (let r = -0.5; r <= 0.5; r += 1) {
              const tx2 = c * spacingX;
              const tz2 = r * spacingZ;
              const cylMesh = new THREE.Mesh(new THREE.CylinderGeometry(TUBE_R, TUBE_R, TUBE_H, 24), A.canMats[sIdx++ % A.canMats.length]);
              cylMesh.position.set(tx2, 0, tz2);
              tubes.add(cylMesh);

              for (const ry of RIB_YS) {
                bp.cyl(TUBE_R * 1.075, TUBE_R * 1.075, 0.085, tx2, ry, tz2, A.sandLightM, 20);
                bp.cyl(TUBE_R * 1.095, TUBE_R * 1.095, 0.025, tx2, ry, tz2, A.sandDarkM, 20);
              }
              bp.cyl(TUBE_R * 1.06, TUBE_R * 1.05, 0.12, tx2, TUBE_H * 0.5 + 0.04, tz2, A.sandLightM, 20);
              bp.box(TUBE_R * 2.22, 0.055, TUBE_R * 2.22, tx2, TUBE_H * 0.5 + 0.09, tz2, A.sandLightM);
              bp.cyl(TUBE_R * 0.92, TUBE_R * 0.92, 0.012, tx2, TUBE_H * 0.5 + 0.12, tz2, A.tireM, 20);
              const lid = new THREE.Mesh(new THREE.CylinderGeometry(TUBE_R * 0.93, TUBE_R * 0.98, 0.06, 20), A.sandDarkM);
              lid.position.set(tx2, TUBE_H * 0.5 + 0.15, tz2);
              tubes.add(lid);
              sys.tubeLids.push(lid);
              bp.cyl(TUBE_R * 1.10, TUBE_R * 1.12, 0.16, tx2, -TUBE_H * 0.5 + 0.06, tz2, A.sandDarkM, 20);

              if (c !== 0) {
                const sideSign = Math.sign(c);
                bp.box(0.12, 0.62, 0.24, tx2 + sideSign * (TUBE_R + 0.05), -TUBE_H * 0.5 + 0.42, tz2, A.sandLightM);
                bp.box(0.04, 0.54, 0.18, tx2 + sideSign * (TUBE_R + 0.11), -TUBE_H * 0.5 + 0.42, tz2, A.sandDarkM);
                bp.cyl(0.055, 0.055, 0.08, tx2 + sideSign * (TUBE_R + 0.02), 2.18, tz2 + 0.14, A.gunmetalM, 10, 0, Math.PI / 2);
                const cabCurve = new THREE.CatmullRomCurve3([
                  V3(tx2 + sideSign * (TUBE_R + 0.03), 2.24, tz2 - 0.16),
                  V3(tx2 + sideSign * (TUBE_R + 0.05), 1.65, tz2 - 0.20),
                  V3(tx2 + sideSign * (TUBE_R + 0.03), 0.95, tz2 - 0.16)
                ]);
                bp.put(new THREE.TubeGeometry(cabCurve, 12, 0.016, 6, false), A.darkSteelM);
              }
              // Индивидуальный ствол каждой из 6 труб: ракета стартует изнутри, нос под самой крышкой
              sys.canisterLocalMuzzles.push(new THREE.Vector3(tx2, -0.45, tz2));
            }
          }

          // Нижние квадратные опоры с номерами «1»/«2» и «5»/«6»
          const clampY = -1.24;
          bp.box(spacingX * 2 + TUBE_R * 2.25, 0.34, spacingZ + TUBE_R * 2.25, 0, clampY, 0, A.sandDarkM);
          const sideNumPairs = [
            { x: -(spacingX + TUBE_R * 1.18), rotY: -Math.PI / 2, mats: [A.numMats['1'], A.numMats['2']] },
            { x: +(spacingX + TUBE_R * 1.18), rotY: +Math.PI / 2, mats: [A.numMats['6'], A.numMats['5']] }
          ];
          for (const side of sideNumPairs) {
            for (let i = 0; i < 2; i++) {
              const bz = (i === 0 ? -0.5 : 0.5) * spacingZ;
              bp.box(0.18, 0.38, TUBE_R * 2.18, side.x - Math.sign(side.x) * 0.06, clampY, bz, A.sandLightM);
              const numPlane = new THREE.Mesh(new THREE.PlaneGeometry(TUBE_R * 2.10, 0.35), side.mats[i]);
              numPlane.position.set(side.x + Math.sign(side.x) * 0.035, clampY, bz);
              numPlane.rotation.y = side.rotY;
              tubes.add(numPlane);
            }
          }

          // Реальные песчаные силовые опоры-кронштейны с болтами в середине блока ТПК
          const cradleY = 0.14;
          bp.box(spacingX * 2 + TUBE_R * 2.44, 0.18, 0.16, 0, cradleY, +0.80, A.sandLightM);
          bp.box(spacingX * 2 + TUBE_R * 2.44, 0.18, 0.16, 0, cradleY, -0.80, A.sandLightM);
          for (const sx of [-1.20, 1.20]) {
            bp.box(0.14, 0.16, 1.72, sx, cradleY, 0, A.sandLightM);
            for (const cz of [-0.41, 0.41]) {
              bp.box(0.20, 0.34, 0.16, sx, cradleY, cz, A.sandDarkM);
              bp.cyl(0.035, 0.035, 0.24, sx, cradleY + 0.08, cz, A.gunmetalM, 8, 0, Math.PI / 2);
              bp.cyl(0.035, 0.035, 0.24, sx, cradleY - 0.08, cz, A.gunmetalM, 8, 0, Math.PI / 2);
            }
          }
          for (const cx of [-1.18, -0.41, 0.41, 1.18]) {
            for (const cz of [-0.82, 0.82]) {
              bp.box(0.14, 0.32, 0.14, cx, cradleY, cz, A.sandDarkM);
              bp.cyl(0.028, 0.028, 0.18, cx, cradleY + 0.08, cz, A.gunmetalM, 8, Math.PI / 2, 0);
              bp.cyl(0.028, 0.028, 0.18, cx, cradleY - 0.08, cz, A.gunmetalM, 8, Math.PI / 2, 0);
            }
          }

          bp.flush(tubes);
          sys.podGroup = tubes;
          sys.unitGroup = unit;
          unit.add(tubes);

          // 3. Подъёмная А-рама эректора, 2 гидроцилиндра со стальными трубками и пучки чёрных гидрошлангов
          const yokeY = tubes.position.y + cradleY;
          const yokeZ = -0.76;
          for (const sx of [-1.14, 1.14]) {
            bt.beam(V3(sx, 1.24, -0.18), V3(sx, yokeY, yokeZ), 0.16, 0.20, A.sandLightM);
            bt.beam(V3(sx, 2.00, -0.66), V3(sx, yokeY - 0.12, yokeZ - 0.10), 0.11, 0.13, A.sandDarkM);
            for (const frac of [0.35, 0.65]) bt.box(0.14, 0.10, 0.48, sx, 1.6 + frac * (yokeY - 1.8), -0.45 - frac * 0.34, A.sandDarkM);
            bt.box(0.26, 0.28, 0.34, sx, 1.20, 0.42, A.sandDarkM);
            bt.cyl(0.055, 0.055, 0.34, sx, 1.24, 0.42, A.gunmetalM, 10, 0, Math.PI / 2);

            const pBot = V3(sx * 0.97, 1.26, 0.42);
            const pMid = V3(sx * 0.97, 3.38, -0.16);
            const pTop = V3(sx * 0.97, yokeY - 0.16, yokeZ + 0.04);
            bt.rod(pBot, pMid, 0.11, A.sandLightM, 14);
            bt.cyl(0.142, 0.142, 0.14, pMid.x, pMid.y, pMid.z, A.sandDarkM, 14, -0.26, 0);
            bt.rod(pMid, pTop, 0.064, A.chromeM, 14);
            bt.rod(pBot.clone().add(V3(Math.sign(sx) * 0.12, 0.18, 0)), pMid.clone().add(V3(Math.sign(sx) * 0.12, -0.12, 0)), 0.015, A.gunmetalM, 6);
            bt.box(0.22, 0.22, 0.26, pTop.x, pTop.y, pTop.z, A.sandDarkM);
            bt.cyl(0.045, 0.045, 0.28, pTop.x, pTop.y, pTop.z, A.gunmetalM, 8, 0, Math.PI / 2);

            for (const h of [{ dx: -0.09, sag: 0.42, r: 0.027 }, { dx: -0.02, sag: 0.34, r: 0.024 }, { dx: 0.05, sag: 0.48, r: 0.025 }, { dx: 0.11, sag: 0.26, r: 0.020 }]) {
              const curve = new THREE.CatmullRomCurve3([
                V3(sx * 0.72 + h.dx, 1.18, 0.64),
                V3(sx * 0.84 + h.dx, 1.50, 0.14),
                V3(sx * 0.92 + h.dx, 2.28 - h.sag * 0.25, -0.08 + h.sag * 0.32),
                V3(sx * 0.95 + h.dx, 3.22, -0.44),
                V3(sx * 0.86 + h.dx, 4.18, -0.76)
              ]);
              bt.put(new THREE.TubeGeometry(curve, 20, h.r, 6, false), A.darkSteelM);
            }
          }
          bt.box(2.50, 0.24, 0.24, 0, yokeY, yokeZ, A.sandLightM);
          for (const sx of [-0.90, 0.90]) {
            bt.beam(V3(sx * 1.24, yokeY - 0.56, yokeZ), V3(sx * 0.68, yokeY - 0.06, yokeZ), 0.14, 0.18, A.sandLightM);
            bt.box(0.08, 0.18, 0.16, sx * 1.18, yokeY + 0.18, yokeZ, A.sandDarkM);
            bt.cyl(0.035, 0.035, 0.12, sx * 1.18, yokeY + 0.22, yokeZ, A.gunmetalM, 8, 0, Math.PI / 2);
          }
          bt.box(2.08, 0.16, 0.24, 0, 1.22, 0.64, A.gunmetalM);
          bt.flush(unit);

          sys.launcherPos.set(wx, (tubesBaseY + TUBE_H + 0.22) * scale, wz - 1.62 * scale);
        }

        // Гарантируем, что launcherPos.y всегда учитывает реальную высоту рельефа под батареей!
        sys.launcherPos.y += wrapper.position.y;

        // Небольшая цветная метка-маячок у основания установки
        const beacon = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.12, 0.55), accentMat);
        beacon.position.set(0, 0.32, 2.2);
        unit.add(beacon);

        unit.traverse((child) => {
          child.renderOrder = 18;
        });
        wrapper.add(unit);
        this.batteryGroup.add(wrapper);
        this.batteryObjects[sys.id] = wrapper;
    }

    // Тактические маркеры-точки всех батарей ПВО на карте (управляются кнопкой «📍 Отметить ПВО»)
    _buildBatteryMarkers() {
      this.batteryMarkersGroup = new THREE.Group();
      this.batteryMarkersGroup.visible = this.showBatteryMarkers;
      this.batteryMarkers = {};
      this.scene.add(this.batteryMarkersGroup);
      this.systems.forEach((sys) => this._createBatteryMarker(sys));
    }

    _createBatteryMarker(sys) {
      const lp = sys.launcherPos || new THREE.Vector3(sys.centerXZ.x, 0, sys.centerXZ.z);
      const group = new THREE.Group();
      group.position.set(lp.x, Math.max(0, lp.y - 0.004), lp.z);

      const ptGeo = new THREE.BufferGeometry();
      ptGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
      const outerMat = new THREE.PointsMaterial({ map: dotMap(), alphaTest: 0.35, transparent: true,
        color: sys.colorHex,
        size: 11,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        depthTest: false
      });
      const outerPt = new THREE.Points(ptGeo, outerMat);
      outerPt.renderOrder = 25;

      const coreGeo = new THREE.BufferGeometry();
      coreGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
      const coreMat = new THREE.PointsMaterial({ map: dotMap(), alphaTest: 0.35, transparent: true,
        color: 0xffffff,
        size: 4.5,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        depthTest: false
      });
      const corePt = new THREE.Points(coreGeo, coreMat);
      corePt.renderOrder = 26;

      const codeMap = {
        'iron-dome': 'ЖК',
        'davids-sling': 'ПД',
        'arrow-2': 'Х2',
        'arrow-3': 'Х3'
      };
      const baseCode = codeMap[sys.typeId || sys.id] || 'ПВО';
      const lat = sys.centerLatLon ? sys.centerLatLon[0] : 32.08;
      const lon = sys.centerLatLon ? sys.centerLatLon[1] : 34.78;
      const sector = lat > 32.55 ? 'С' : lat < 31.45 ? 'Ю' : lon > 35.15 ? 'В' : 'Ц';
      const shortCode = `${baseCode}-${sector}`;
      const label = makeLabelSprite(shortCode, sys.color, 'rgba(5, 12, 24, 0.72)');
      label.renderOrder = 26;
      group.add(outerPt, corePt, label);

      this.batteryMarkersGroup.add(group);
      this.batteryMarkers[sys.id] = { group, outerPt, outerMat, corePt, coreMat, label, sys, shortCode };
    }

    setShowBatteryMarkers(val) {
      this.showBatteryMarkers = !!val;
      if (this.batteryMarkersGroup) {
        this.batteryMarkersGroup.visible = this.showBatteryMarkers;
      }
      this._updateDomeHighlight();
    }

    startPlacementMode(typeId) {
      this._clearRangeRingPreview();
      this.placementMode = { category: 'defense', typeId };
      if (this.callbacks.onPlacementChange) {
        this.callbacks.onPlacementChange(this.placementMode);
      }
    }

    startThreatPlacementMode(presetKey) {
      this._clearRangeRingPreview();
      this.placementMode = { category: 'threat', presetKey };
      if (this.callbacks.onPlacementChange) {
        this.callbacks.onPlacementChange(this.placementMode);
      }
    }

    startThreatTargetMode(presetKey, launcher) {
      const preset = window.THREAT_PRESETS && window.THREAT_PRESETS[presetKey];
      if (!preset || !launcher) {
        this.cancelPlacementMode();
        return;
      }
      const maxRangeKm = preset.maxRangeKm || 2000;
      const minRangeKm = preset.minRangeKm || 4;
      this._showRangeRingPreview(launcher.basePos, maxRangeKm, minRangeKm, preset.colorHex);
      this.placementMode = {
        category: 'threat-target',
        presetKey,
        launcher,
        maxRangeKm,
        minRangeKm,
        errorMsg: null
      };
      if (this.callbacks.onPlacementChange) {
        this.callbacks.onPlacementChange(this.placementMode);
      }
    }

    cancelPlacementMode() {
      if (!this.placementMode) return;
      // Отмена выбора цели ничего не назначает: новая ПУ остаётся без цели и не стреляет, прежняя цель сохраняется
      const pm = this.placementMode;
      if (pm.category === 'threat-target' && pm.launcher && !pm.launcher.targetLatLon) this._logNoTarget(pm.presetKey);
      this._clearRangeRingPreview();
      this.placementMode = null;
      if (this.callbacks.onPlacementChange) {
        this.callbacks.onPlacementChange(null);
      }
    }

    _clearRangeRingPreview() {
      if (this.placementRangePreview) {
        this.scene.remove(this.placementRangePreview);
        this.placementRangePreview.traverse((obj) => {
          if (obj.geometry) obj.geometry.dispose();
          if (obj.material) obj.material.dispose();
        });
        this.placementRangePreview = null;
      }
    }

    _showRangeRingPreview(centerPos, maxRangeKm, minRangeKm, colorHex) {
      this._clearRangeRingPreview();
      const group = new THREE.Group();
      group.position.set(centerPos.x, 0, centerPos.z);

      const maxR = maxRangeKm * window.KM_TO_UNITS;
      const minR = (minRangeKm || 0) * window.KM_TO_UNITS;
      const lift = this.showTerrain3D ? 0.032 : 0.08;

      const drapeGeo = (geo, extraLift = 0) => {
        const pos = geo.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          const rx = pos.getX(i);
          const rz = pos.getZ(i);
          const ty = this.getTerrainY(centerPos.x + rx, centerPos.z + rz);
          pos.setY(i, ty + lift + extraLift);
        }
        pos.needsUpdate = true;
      };

      // Полупрозрачная зона досягаемости (повторяет 3D-рельеф гор, не проходя сквозь землю!)
      const discGeo = new THREE.RingGeometry(Math.max(0.01, minR), maxR, 96, this.showTerrain3D ? 10 : 1);
      discGeo.rotateX(-Math.PI / 2);
      drapeGeo(discGeo, 0);
      const discMat = fadeLineInHaze(new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.12,
        side: THREE.DoubleSide,
        depthWrite: false,
        depthTest: !!this.showTerrain3D
      }));
      const disc = new THREE.Mesh(discGeo, discMat);
      disc.renderOrder = 17;
      group.add(disc);

      // Чёткая граница максимальной дальности поверх гор
      const outerPts = [];
      for (let i = 0; i <= 128; i++) {
        const a = (i / 128) * Math.PI * 2;
        const rx = Math.cos(a) * maxR;
        const rz = Math.sin(a) * maxR;
        const ty = this.getTerrainY(centerPos.x + rx, centerPos.z + rz);
        outerPts.push(new THREE.Vector3(rx, ty + lift + 0.01, rz));
      }
      const outerLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(outerPts),
        fadeLineInHaze(new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.9, depthTest: !!this.showTerrain3D }))
      );
      outerLine.frustumCulled = false;
      outerLine.renderOrder = 18;
      group.add(outerLine);

      // Запрещённая «мёртвая зона» минимальной дальности поверх рельефа
      if (minRangeKm >= 4) {
        const deadGeo = new THREE.RingGeometry(0.001, minR, 64, this.showTerrain3D ? 4 : 1);
        deadGeo.rotateX(-Math.PI / 2);
        drapeGeo(deadGeo, 0.002);
        const deadDisc = new THREE.Mesh(
          deadGeo,
          fadeLineInHaze(new THREE.MeshBasicMaterial({
            color: 0xef4444,
            transparent: true,
            opacity: 0.14,
            side: THREE.DoubleSide,
            depthWrite: false,
            depthTest: !!this.showTerrain3D
          }))
        );
        deadDisc.renderOrder = 17;
        group.add(deadDisc);

        const innerPts = [];
        for (let i = 0; i <= 64; i++) {
          const a = (i / 64) * Math.PI * 2;
          const rx = Math.cos(a) * minR;
          const rz = Math.sin(a) * minR;
          const ty = this.getTerrainY(centerPos.x + rx, centerPos.z + rz);
          innerPts.push(new THREE.Vector3(rx, ty + lift + 0.01, rz));
        }
        const innerLine = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(innerPts),
          fadeLineInHaze(new THREE.LineBasicMaterial({ color: 0xf87171, transparent: true, opacity: 0.85, depthTest: !!this.showTerrain3D }))
        );
        innerLine.frustumCulled = false;
        innerLine.renderOrder = 18;
        group.add(innerLine);
      }

      this.scene.add(group);
      this.placementRangePreview = group;
    }

    _dropLauncherTarget(launcher) {
      launcher.targetLatLon = null;
      launcher.targetName = null;
      if (launcher.targetOverlay && this.threatLauncherMarkersGroup) {
        this.threatLauncherMarkersGroup.remove(launcher.targetOverlay);
        launcher.targetOverlay.traverse((o) => {
          if (o.geometry) o.geometry.dispose();
          if (o.material) o.material.dispose();
        });
        launcher.targetOverlay = null;
      }
    }

    _aimLauncherAt(launcher, tLat, tLon) {
      if (!launcher) return;
      const targetXZ = window.latLonToXZ(tLat, tLon);
      const yawToTarget = Math.atan2(targetXZ.x - launcher.basePos.x, targetXZ.z - launcher.basePos.z);

      launcher.targetLatLon = [tLat, tLon];
      launcher.targetName = this._guessLocationName(tLat, tLon);
      launcher.yaw = yawToTarget;

      // Поворачиваем 3D-установку точно на новую цель и пересчитываем мировые координаты дул/вектора пуска!
      if (launcher.rig) {
        launcher.rig.rotation.y = yawToTarget;
        launcher.root.updateMatrixWorld(true);
        if (launcher.kind === 'rocket' && launcher.podGroup) {
          launcher.muzzlePos = launcher.podGroup.localToWorld(new THREE.Vector3(0, 0.15, 0.18 + 3.28 * 0.5 + 0.12));
          const p0 = launcher.podGroup.localToWorld(new THREE.Vector3(0, 0, 0));
          const p1 = launcher.podGroup.localToWorld(new THREE.Vector3(0, 0, 1));
          launcher.launchDir = p1.sub(p0).normalize();
        } else if (launcher.kind === 'ballisticSpace' || launcher.kind === 'ballisticMid') {
          launcher.launchPos = launcher.rig.localToWorld(new THREE.Vector3(0, window.Shahab3Model.launchY(launcher.kind), -4.45));
          launcher.basePadPos = launcher.rig.localToWorld(new THREE.Vector3(0, 0, -4.45));
        } else if (launcher.launchLocal) {
          launcher.launchPos = launcher.rig.localToWorld(launcher.launchLocal.clone());
          launcher.launchDir = window.FlyerModels.launchDir(launcher.kind, yawToTarget);
          launcher.yaw = yawToTarget;
        }
      }

      // Аккуратная точка попадания выбранной цели на карте (БЕЗ линии/стрелки — только точка цели!)
      if (this.threatLauncherMarkersGroup) {
        if (launcher.targetOverlay) {
          this.threatLauncherMarkersGroup.remove(launcher.targetOverlay);
          launcher.targetOverlay.traverse((o) => {
            if (o.geometry) o.geometry.dispose();
            if (o.material) o.material.dispose();
          });
        }
        const preset = window.THREAT_PRESETS && window.THREAT_PRESETS[launcher.kind];
        const colorHex = preset ? preset.colorHex : 0xef4444;
        const ov = new THREE.Group();
        ov.position.set(targetXZ.x, 0.16, targetXZ.z);

        const outerGeo = new THREE.BufferGeometry();
        outerGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
        const outerPt = new THREE.Points(
          outerGeo,
          new THREE.PointsMaterial({ map: dotMap(), alphaTest: 0.35, transparent: true,
            color: 0xef4444,
            size: 10,
            sizeAttenuation: false,
            transparent: true,
            opacity: 0.92,
            depthWrite: false
          })
        );
        outerPt.renderOrder = 25;

        const innerGeo = new THREE.BufferGeometry();
        innerGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
        const innerPt = new THREE.Points(
          innerGeo,
          new THREE.PointsMaterial({ map: dotMap(), alphaTest: 0.35, transparent: true,
            color: colorHex,
            size: 5,
            sizeAttenuation: false,
            transparent: true,
            opacity: 0.98,
            depthWrite: false
          })
        );
        innerPt.renderOrder = 26;

        ov.add(outerPt, innerPt);
        this.threatLauncherMarkersGroup.add(ov);
        launcher.targetOverlay = ov;
      }

      if (this.callbacks.onThreatLaunchersChange) {
        this.callbacks.onThreatLaunchersChange(this._getThreatLauncherCounts(), this.getAllThreatLaunchers());
      }
    }

    _findThreatLauncherById(id) {
      const lists = [
        ['rocket', this.mlrsLaunchers || []],
        ['ballisticMid', (this.shahabLaunchers && this.shahabLaunchers.ballisticMid) || []],
        ['ballisticSpace', (this.shahabLaunchers && this.shahabLaunchers.ballisticSpace) || []],
        ['drone', (this.padLaunchers && this.padLaunchers.drone) || []],
        ['cruise', (this.padLaunchers && this.padLaunchers.cruise) || []]
      ];
      for (const [presetKey, list] of lists) {
        const idx = list.findIndex((l) => l.id === id);
        if (idx !== -1) return { presetKey, list, idx, launcher: list[idx] };
      }
      return null;
    }

    getAllThreatLaunchers() {
      const result = [];
      const order = [
        ['drone', (this.padLaunchers && this.padLaunchers.drone) || []],
        ['rocket', this.mlrsLaunchers || []],
        ['cruise', (this.padLaunchers && this.padLaunchers.cruise) || []],
        ['ballisticMid', (this.shahabLaunchers && this.shahabLaunchers.ballisticMid) || []],
        ['ballisticSpace', (this.shahabLaunchers && this.shahabLaunchers.ballisticSpace) || []]
      ];
      order.forEach(([presetKey, list]) => {
        const preset = window.THREAT_PRESETS && window.THREAT_PRESETS[presetKey];
        if (!preset) return;
        list.forEach((l, i) => {
          const hasTarget = !!l.targetLatLon;
          const tPt = hasTarget ? window.latLonToXZ(l.targetLatLon[0], l.targetLatLon[1]) : l.basePos;
          const distKm = Math.round(Math.hypot(tPt.x - l.basePos.x, tPt.z - l.basePos.z) / window.KM_TO_UNITS);
          result.push({
            id: l.id,
            presetKey,
            index: i + 1,
            canDelete: true,
            label: preset.label,
            color: preset.color,
            locationName: l.locationName || this._guessLocationName(l.lat, l.lon),
            hasTarget,
            targetName: hasTarget ? l.targetName || 'Цель назначена' : 'Нет цели',
            distanceKm: distKm,
            minRangeKm: preset.minRangeKm || 4,
            maxRangeKm: preset.maxRangeKm || 2000
          });
        });
      });
      return result;
    }

    startMoveLauncherMode(id) {
      const found = this._findThreatLauncherById(id);
      if (!found) return;
      this._clearRangeRingPreview();
      this.placementMode = {
        category: 'threat-move',
        launcherId: id,
        presetKey: found.presetKey,
        launcher: found.launcher
      };
      if (this.callbacks.onPlacementChange) {
        this.callbacks.onPlacementChange(this.placementMode);
      }
    }

    startEditLauncherTarget(id) {
      const found = this._findThreatLauncherById(id);
      if (!found) return;
      this.startThreatTargetMode(found.presetKey, found.launcher);
    }

    moveLauncherTo(id, lat, lon) {
      const found = this._findThreatLauncherById(id);
      if (!found) return;
      const { presetKey, launcher } = found;
      const preset = window.THREAT_PRESETS && window.THREAT_PRESETS[presetKey];
      const newXZ = window.latLonToXZ(lat, lon);
      const locName = this._guessLocationName(lat, lon);

      const groundY = this.getTerrainY(newXZ.x, newXZ.z);
      launcher.lat = lat;
      launcher.lon = lon;
      launcher.locationName = locName;
      launcher.basePos.set(newXZ.x, groundY + 0.002, newXZ.z);
      if (launcher.root) {
        launcher.root.position.set(newXZ.x, groundY + 0.002, newXZ.z);
        launcher.root.updateMatrixWorld(true);
      }

      // Переносим маркер ПУ прямо над визуальной 3D-установкой на реальной высоте рельефа
      const mk = (this.threatLauncherMarkers || []).find((m) => m.launcher === launcher);
      if (mk) {
        mk.group.position.set(newXZ.x, groundY + 0.006, newXZ.z);
        if (mk.label) {
          mk.group.remove(mk.label);
          if (mk.label.material && mk.label.material.map) mk.label.material.map.dispose();
          if (mk.label.material) mk.label.material.dispose();
          const newLbl = makeLabelSprite(`🎯 ${preset ? preset.label : presetKey} · ${locName}`, preset ? preset.color : '#38bdf8');
          newLbl.renderOrder = 26;
          mk.group.add(newLbl);
          mk.label = newLbl;
        }
      }

      // Проверяем, попадает ли текущая цель в реальный диапазон [minRangeKm, maxRangeKm] с нового места
      const curTgt = launcher.targetLatLon;
      const tgtXZ = curTgt && window.latLonToXZ(curTgt[0], curTgt[1]);
      const distKm = curTgt ? Math.hypot(tgtXZ.x - newXZ.x, tgtXZ.z - newXZ.z) / window.KM_TO_UNITS : Infinity;
      const minR = (preset && preset.minRangeKm) || 4;
      const maxR = (preset && preset.maxRangeKm) || 2000;

      this._log(
        `↔ ПУ ПЕРЕМЕЩЕНА [${preset ? preset.label : presetKey}]`,
        `Новая позиция: ${locName} (${lat.toFixed(2)}°N, ${lon.toFixed(2)}°E)`,
        preset ? preset.color : '#38bdf8'
      );

      if (distKm >= minR && distKm <= maxR) {
        this._aimLauncherAt(launcher, curTgt[0], curTgt[1]);
        this.placementMode = null;
        this._clearRangeRingPreview();
        if (this.callbacks.onPlacementChange) {
          this.callbacks.onPlacementChange(null);
        }
      } else {
        // Цели нет или старая теперь вне диапазона (тогда она снимается) — сразу открываем выбор новой цели с кругом дальности!
        this._dropLauncherTarget(launcher);
        this.startThreatTargetMode(presetKey, launcher);
      }

      if (this.callbacks.onThreatLaunchersChange) {
        this.callbacks.onThreatLaunchersChange(this._getThreatLauncherCounts(), this.getAllThreatLaunchers());
      }
    }

    removeThreatLauncher(id) {
      const found = this._findThreatLauncherById(id);
      if (!found) return false;
      const { presetKey, list, idx, launcher } = found;
      list.splice(idx, 1);

      if (launcher.root) {
        this.scene.remove(launcher.root);
      }
      if (launcher.targetOverlay && this.threatLauncherMarkersGroup) {
        this.threatLauncherMarkersGroup.remove(launcher.targetOverlay);
        launcher.targetOverlay.traverse((o) => {
          if (o.geometry) o.geometry.dispose();
          if (o.material) o.material.dispose();
        });
      }
      const mkIdx = (this.threatLauncherMarkers || []).findIndex((m) => m.launcher === launcher);
      if (mkIdx !== -1) {
        const mk = this.threatLauncherMarkers[mkIdx];
        this.threatLauncherMarkersGroup.remove(mk.group);
        this.threatLauncherMarkers.splice(mkIdx, 1);
      }
      if (this.placementMode && this.placementMode.launcher === launcher) {
        this.cancelPlacementMode();
      }

      const preset = window.THREAT_PRESETS && window.THREAT_PRESETS[presetKey];
      this._log(`🗑 ПУ УДАЛЕНА`, `${preset ? preset.label : presetKey} · ${launcher.locationName || ''}`, '#94a3b8');
      if (this.callbacks.onThreatLaunchersChange) {
        this.callbacks.onThreatLaunchersChange(this._getThreatLauncherCounts(), this.getAllThreatLaunchers());
      }
      return true;
    }

    _pickGroundPoint(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1
      );
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(ndc, this.camera);
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
      const hit = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(plane, hit)) return null;
      if (!this.showTerrain3D) return hit;

      // Точный raymarch + бинарный поиск пересечения луча с 3D-поверхностью гор (чтобы клик по вершине Хермона ставил ПУ/ПВО ровно на вершину!)
      const origin = raycaster.ray.origin;
      const dir = raycaster.ray.direction;
      const maxT = origin.distanceTo(hit);
      const steps = 48;
      let prevT = 0;
      const p = new THREE.Vector3();
      for (let i = 1; i <= steps; i++) {
        const t = (i / steps) * maxT;
        p.copy(origin).addScaledVector(dir, t);
        const terrY = this.getTerrainY(p.x, p.z);
        if (p.y <= terrY) {
          let lo = prevT;
          let hi = t;
          for (let b = 0; b < 10; b++) {
            const mid = (lo + hi) * 0.5;
            p.copy(origin).addScaledVector(dir, mid);
            if (p.y <= this.getTerrainY(p.x, p.z)) hi = mid;
            else lo = mid;
          }
          p.copy(origin).addScaledVector(dir, hi);
          p.y = this.getTerrainY(p.x, p.z);
          return p;
        }
        prevT = t;
      }
      hit.y = this.getTerrainY(hit.x, hit.z);
      return hit;
    }

    _guessLocationName(lat, lon) {
      // 1. Сначала строго определяем зарубежные регионы за границами Израиля (чтобы позиции в Ливане/Иордании/Сирии/Газе/Синае не подписывались ближайшим израильским городом!)
      // Сектор Газа
      if (lat >= 31.22 && lat <= 31.60 && lon >= 34.20 && lon <= 34.56) {
        const gazaEastBound = 34.26 + ((lat - 31.22) / (31.60 - 31.22)) * 0.29;
        if (lon <= gazaEastBound) {
          return 'Сектор Газа';
        }
      }

      // Ливан (к северу от «Синей линии» Рош-ха-Никра → Метула → гора Дов)
      if (lon < 35.68) {
        const lebanonBorderLat =
          lon <= 35.48
            ? 33.095 + Math.max(0, lon - 35.10) * 0.04
            : 33.285; // Выступ Галилейского пальца до Метулы
        if (lat > lebanonBorderLat) {
          if (Math.hypot((lat - 33.89) * 111, (lon - 35.50) * 92) < 28) return 'Бейрут';
          return lat < 33.48 ? 'Южный Ливан' : 'Ливан';
        }
      }

      // Сирия (к востоку от Голан / севернее Ярмука)
      if (lat >= 32.72 && lon > 35.87) {
        if (Math.hypot((lat - 33.51) * 111, (lon - 36.29) * 93) < 42) return 'Дамаск';
        return 'Сирия';
      }
      if (lat > 33.34 && lon >= 35.68) {
        return 'Сирия';
      }

      // Иордания (к востоку от р. Иордан / Мёртвого моря / Аравы)
      const jordanBorderLon =
        lat >= 32.10
          ? 35.58
          : lat >= 31.05
            ? 35.52
            : 35.02 + Math.max(0, (lat - 29.52) / (31.05 - 29.52)) * 0.42;
      if (lat < 32.72 && lon > jordanBorderLon && lon < 39.2 && lat > 29.18) {
        if (Math.hypot((lat - 31.95) * 111, (lon - 35.93) * 94) < 34) return 'Амман (Иордания)';
        return 'Иордания';
      }

      // Дальние страны региона
      if (lon >= 39.2 && lon < 46.2 && lat > 29.0 && lat < 37.5) {
        if (Math.hypot((lat - 33.31) * 111, (lon - 44.36) * 93) < 85) return 'Багдад (Ирак)';
        return 'Ирак';
      }
      if (lon >= 46.2 && lat > 25.0) return 'Иран';
      if (lat <= 29.18 && lon > 34.95) return lat < 20.0 ? 'Йемен' : 'Саудовская Аравия';
      if (lon >= 36.5 && lat <= 29.5) return 'Саудовская Аравия';

      // Синай / Египет (к западу от границы Рафиах — Эйлат)
      if (lat < 31.26) {
        const sinaiBorderLon = 34.22 + ((31.26 - lat) / (31.26 - 29.49)) * 0.68;
        if (lon < sinaiBorderLon) {
          return 'Синай (Египет)';
        }
      }

      // 2. В пределах Израиля и Иудеи/Самарии — точные города с реалистичным радиусом
      const places = [
        // Север Израиля (Галилея, Крайот, Голаны)
        ['Кармиэль', 32.919, 35.296, 12],
        ['Нагария', 33.008, 35.098, 10],
        ['Акко', 32.928, 35.082, 10],
        ['Маалот-Таршиха', 33.017, 35.272, 11],
        ['Крайот', 32.835, 35.075, 10],
        ['Хайфа', 32.794, 34.989, 14],
        ['Йокнеам', 32.659, 35.109, 12],
        ['Назарет', 32.700, 35.303, 13],
        ['Цфат', 32.965, 35.496, 13],
        ['Тверия', 32.792, 35.531, 14],
        ['Кирьят-Шмона', 33.207, 35.571, 14],
        ['Афула', 32.607, 35.290, 14],
        ['Бейт-Шеан', 32.497, 35.498, 14],
        ['Кацрин (Голаны)', 32.993, 35.691, 18],
        ['Голаны', 33.05, 35.76, 26],

        // Центр и Прибрежная равнина
        ['Хадера', 32.434, 34.919, 14],
        ['Нетания', 32.322, 34.853, 14],
        ['Кфар-Саба', 32.178, 34.907, 11],
        ['Герцлия', 32.162, 34.844, 10],
        ['Тель-Авив', 32.085, 34.781, 13],
        ['Петах-Тиква', 32.087, 34.887, 10],
        ['Ришон-ле-Цион', 31.973, 34.792, 11],
        ['Реховот', 31.893, 34.811, 11],
        ['Модиин', 31.897, 35.010, 13],
        ['Иерусалим', 31.768, 35.214, 17],
        ['Бейт-Шемеш', 31.747, 34.988, 14],
        ['Ашдод', 31.804, 34.655, 13],
        ['Ашкелон', 31.669, 34.574, 13],
        ['Сдерот', 31.525, 34.596, 12],
        ['Кирьят-Гат', 31.610, 34.764, 15],

        // Юг (Негев и Эйлат)
        ['Беэр-Шева', 31.253, 34.791, 22],
        ['Димона', 31.069, 35.033, 20],
        ['Арад', 31.261, 35.213, 20],
        ['Мицпе-Рамон', 30.610, 34.801, 35],
        ['Эйлат', 29.558, 34.948, 30],

        // Иудея и Самария
        ['Дженин', 32.460, 35.300, 14],
        ['Тулькарм', 32.311, 35.028, 11],
        ['Шхем', 32.222, 35.262, 14],
        ['Рамалла', 31.903, 35.203, 13],
        ['Хеврон', 31.532, 35.099, 16]
      ];
      let bestName = null;
      let bestDistKm = Infinity;
      for (const [name, pLat, pLon, maxR] of places) {
        const dLatKm = (lat - pLat) * 111;
        const dLonKm = (lon - pLon) * 111 * Math.cos((lat * Math.PI) / 180);
        const d = Math.hypot(dLatKm, dLonKm);
        if (d < maxR && d < bestDistKm) {
          bestDistKm = d;
          bestName = name;
        }
      }
      if (bestName) return bestName;
      // Резервный регион внутри Израиля
      if (lat >= 32.55) return 'Галилея';
      if (lat >= 31.60) return 'Центр Израиля';
      if (lat >= 29.50) return 'Негев';
      return `${lat.toFixed(2)}°N, ${lon.toFixed(2)}°E`;
    }

    addDefenseSystem(typeId, lat, lon) {
      const template = window.DEFENSE_SYSTEMS.find((s) => s.id === typeId);
      if (!template) return null;

      this.customBatteryCounter += 1;
      const locName = this._guessLocationName(lat, lon);
      const id = `${typeId}-c${this.customBatteryCounter}`;
      const centerXZ = window.latLonToXZ(lat, lon);

      const newSys = {
        ...template,
        id,
        typeId,
        isCustom: true,
        locationLabel: locName,
        name: `${template.name} · ${locName}`,
        centerLatLon: [lat, lon],
        centerXZ
      };

      this.systems.push(newSys);
      this.visibleLayers[id] = true;
      this._createDomeForSystem(newSys);
      this._createBatteryUnit(newSys, centerXZ.x, centerXZ.z, true);
      this._createBatteryMarker(newSys);
      this._updateDomeHighlight();
      this._syncBasePadVisibility();

      this._log(
        `🛡 НОВАЯ БАТАРЕЯ ПВО`,
        `${newSys.name} развёрнута (${lat.toFixed(2)}°N, ${lon.toFixed(2)}°E)`,
        newSys.color
      );

      if (this.callbacks.onSystemsChange) {
        this.callbacks.onSystemsChange([...this.systems]);
      }
      return newSys;
    }

    startMoveDefenseMode(systemId) {
      const sys = this.systems.find((s) => s.id === systemId);
      if (!sys) return;
      this.placementMode = { category: 'defense-move', systemId: sys.id, systemName: sys.name };
      if (this.callbacks.onPlacementChange) {
        this.callbacks.onPlacementChange({ ...this.placementMode });
      }
    }

    moveDefenseSystemTo(systemId, lat, lon) {
      const sys = this.systems.find((s) => s.id === systemId);
      if (!sys) return false;
      const centerXZ = window.latLonToXZ(lat, lon);
      const groundY = this.getTerrainY(centerXZ.x, centerXZ.z);
      const locName = this._guessLocationName(lat, lon);
      const tpl = window.DEFENSE_SYSTEMS.find((s) => s.id === (sys.typeId || sys.id));

      sys.centerLatLon = [lat, lon];
      sys.centerXZ = centerXZ;
      sys.locationLabel = locName;
      if (tpl) sys.name = `${tpl.name} · ${locName}`;
      sys.launcherPos = new THREE.Vector3(centerXZ.x, groundY + 0.002, centerXZ.z);

      // Перемещаем 3D-модель батареи на новую точку и высоту рельефа
      const oldBat = this.batteryObjects[sys.id];
      if (oldBat) {
        this.batteryGroup.remove(oldBat);
        delete this.batteryObjects[sys.id];
      }
      this._createBatteryUnit(sys, centerXZ.x, centerXZ.z, true);

      // Перемещаем маркер батареи
      const oldMk = this.batteryMarkers[sys.id];
      if (oldMk) {
        this.batteryMarkersGroup.remove(oldMk.group);
        delete this.batteryMarkers[sys.id];
      }
      this._createBatteryMarker(sys);

      // Купол строится заново на новом месте: в подписи название места
      const oldDome = this.domeObjects[sys.id];
      if (oldDome) {
        this.scene.remove(oldDome.group);
        oldDome.group.traverse((o) => {
          if (o.geometry && !o.isSprite) o.geometry.dispose();
          if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); }
        });
        this.domeLabels = this.domeLabels.filter((l) => l !== oldDome.label);
        this._createDomeForSystem(sys);
      }
      this._updateDomeHighlight();
      this._syncBasePadVisibility();

      this.placementMode = null;
      if (this.callbacks.onPlacementChange) this.callbacks.onPlacementChange(null);
      if (this.callbacks.onSystemsChange) this.callbacks.onSystemsChange([...this.systems]);
      this._log('ПВО ПЕРЕМЕЩЕНА', `${sys.name} перенесена на новую позицию`, sys.color);
      return true;
    }

    removeDefenseSystem(id) {
      const idx = this.systems.findIndex((s) => s.id === id);
      if (idx === -1) return false;
      const sys = this.systems[idx];
      this.systems.splice(idx, 1);
      delete this.visibleLayers[id];

      const dome = this.domeObjects[id];
      if (dome) {
        this.scene.remove(dome.group);
        this.domeLabels = this.domeLabels.filter((l) => l !== dome.label);
        delete this.domeObjects[id];
      }
      const bat = this.batteryObjects[id];
      if (bat) {
        this.batteryGroup.remove(bat);
        delete this.batteryObjects[id];
      }
      const mk = this.batteryMarkers[id];
      if (mk) {
        this.batteryMarkersGroup.remove(mk.group);
        delete this.batteryMarkers[id];
      }
      if (this.selectedSystemId === id) {
        this.selectedSystemId = this.systems[0] ? this.systems[0].id : null;
      }
      this._updateDomeHighlight();
      this._syncBasePadVisibility();
      this._log(`🗑 БАТАРЕЯ СНЯТА`, `${sys.name} удалена с позиции`, '#94a3b8');

      if (this.callbacks.onSystemsChange) {
        this.callbacks.onSystemsChange([...this.systems]);
      }
      return true;
    }

    // Постоянная детализированная 3D-установка РСЗО БМ-21 «Град» (Урал 6×6) на точке пуска — никогда не исчезает
    _buildMlrsLauncher() {
      this.mlrsLaunchers = [];
      const preset = window.THREAT_PRESETS && window.THREAT_PRESETS.rocket;
      if (!preset) return;
      this._createMlrsLauncherAt(preset.originLatLon[0], preset.originLatLon[1]);
    }

    _getGradV4Assets() {
      if (this._gradV4Assets) return this._gradV4Assets;
      const makeSeamless4BO = (hexStr, seed0) => {
        const S = 256;
        const c = document.createElement('canvas'); c.width = S; c.height = S;
        const cx = c.getContext('2d');
        const col = new THREE.Color(hexStr);
        const r0 = Math.round(col.r * 255), g0 = Math.round(col.g * 255), b0 = Math.round(col.b * 255);
        const img = cx.createImageData(S, S);
        let s = seed0;
        const rn = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
        for (let i = 0; i < S * S; i++) {
          const idx = i * 4;
          const n = (rn() - 0.5) * 14;
          img.data[idx]     = Math.max(0, Math.min(255, Math.round(r0 + n)));
          img.data[idx + 1] = Math.max(0, Math.min(255, Math.round(g0 + n)));
          img.data[idx + 2] = Math.max(0, Math.min(255, Math.round(b0 + n)));
          img.data[idx + 3] = 255;
        }
        cx.putImageData(img, 0, 0);
        for (let i = 0; i < 42; i++) {
          cx.fillStyle = rn() > 0.45 ? 'rgba(26,28,22,0.16)' : 'rgba(148,136,112,0.14)';
          cx.fillRect(rn() * S, rn() * S, 2 + rn() * 6, 1 + rn() * 3);
        }
        const tex = new THREE.CanvasTexture(c);
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        return tex;
      };
      const makeDustyTireTex = () => {
        const S = 128;
        const c = document.createElement('canvas'); c.width = S; c.height = S;
        const cx = c.getContext('2d');
        cx.fillStyle = '#1e1f1d'; cx.fillRect(0, 0, S, S);
        let s = 9182; const rn = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
        for (let i = 0; i < 2400; i++) {
          cx.fillStyle = rn() > 0.36 ? 'rgba(136,124,100,0.24)' : 'rgba(10,11,11,0.28)';
          cx.fillRect(rn() * S, rn() * S, 2, 2);
        }
        const tex = new THREE.CanvasTexture(c);
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        return tex;
      };
      const makeTextTex = (w, h, bg, border, fg, font, txt, transparent = false) => {
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const cx = c.getContext('2d');
        if (!transparent) { cx.fillStyle = bg; cx.fillRect(0, 0, w, h); }
        if (border) { cx.strokeStyle = border; cx.lineWidth = 4; cx.strokeRect(4, 4, w - 8, h - 8); }
        cx.fillStyle = fg; cx.font = font; cx.textAlign = 'center'; cx.textBaseline = 'middle';
        cx.fillText(txt, w * 0.5, h * 0.53);
        return new THREE.CanvasTexture(c);
      };

      const oliveMap = makeSeamless4BO('#47503b', 44819);
      const darkMap  = makeSeamless4BO('#363d2c', 77321);
      const dustyMap = makeSeamless4BO('#525844', 99103);
      const tireMap  = makeDustyTireTex();
      const badgeMap = makeTextTex(256, 64, '#383f2f', '#1f231a', '#9aa28a', 'bold 34px sans-serif', 'У Р А Л');
      const plateMap = makeTextTex(256, 96, '#121415', '#d4d4cc', '#e5e5dc', 'bold 42px monospace', '42-18 БМ');
      const stenMap  = makeTextTex(256, 128, '', '', 'rgba(232,230,218,0.85)', 'bold 78px monospace', '214', true);

      const m = {
        olive:     new THREE.MeshStandardMaterial({ map: oliveMap, roughness: 0.84, metalness: 0.16 }),
        darkOlive: new THREE.MeshStandardMaterial({ map: darkMap,  roughness: 0.86, metalness: 0.22 }),
        dusty:     new THREE.MeshStandardMaterial({ map: dustyMap, roughness: 0.90, metalness: 0.10 }),
        stencil:   new THREE.MeshStandardMaterial({ map: stenMap, transparent: true, roughness: 0.85, metalness: 0.05, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
        badge:     new THREE.MeshStandardMaterial({ map: badgeMap, roughness: 0.70, metalness: 0.24 }),
        plate:     new THREE.MeshStandardMaterial({ map: plateMap, roughness: 0.65, metalness: 0.15 }),
        chassis:   new THREE.MeshStandardMaterial({ color: 0x101213, roughness: 0.84, metalness: 0.36 }),
        steel:     new THREE.MeshStandardMaterial({ color: 0x262b30, roughness: 0.50, metalness: 0.68 }),
        chrome:    new THREE.MeshStandardMaterial({ color: 0x9aa3ab, roughness: 0.22, metalness: 0.92 }),
        cable:     new THREE.MeshStandardMaterial({ color: 0x3b3e40, roughness: 0.65, metalness: 0.55 }),
        rust:      new THREE.MeshStandardMaterial({ color: 0x453022, roughness: 0.78, metalness: 0.42 }),
        wood:      new THREE.MeshStandardMaterial({ color: 0x6a5036, roughness: 0.88, metalness: 0.04 }),
        tire:      new THREE.MeshStandardMaterial({ map: tireMap, roughness: 0.95, metalness: 0.03 }),
        lug:       new THREE.MeshStandardMaterial({ color: 0x141514, roughness: 0.96, metalness: 0.03 }),
        glass:     new THREE.MeshStandardMaterial({ color: 0x1c2c36, roughness: 0.08, metalness: 0.84, transparent: true, opacity: 0.86 }),
        red:       new THREE.MeshStandardMaterial({ color: 0x821810, roughness: 0.44, metalness: 0.16 }),
        amber:     new THREE.MeshStandardMaterial({ color: 0xc86b08, emissive: 0x3c1900, roughness: 0.28, metalness: 0.10 }),
        lamp:      new THREE.MeshStandardMaterial({ color: 0xeae0bc, emissive: 0x342912, roughness: 0.16, metalness: 0.22 }),
        muzzleRim: new THREE.MeshStandardMaterial({ color: 0x22201d, roughness: 0.40, metalness: 0.74 }),
        rocketBody:new THREE.MeshStandardMaterial({ color: 0x3a4033, roughness: 0.68, metalness: 0.28 }),
        fuze:      new THREE.MeshStandardMaterial({ color: 0x7e8385, roughness: 0.34, metalness: 0.78 }),
        bore:      new THREE.MeshBasicMaterial({ color: 0x050607 })
      };

      // Общие геометрии для высокой производительности при множестве ПУ «Град»
      const tirePts = [
        new THREE.Vector2(0.34, -0.18), new THREE.Vector2(0.46, -0.23),
        new THREE.Vector2(0.58, -0.24), new THREE.Vector2(0.65, -0.21),
        new THREE.Vector2(0.665, -0.15), new THREE.Vector2(0.665,  0.15),
        new THREE.Vector2(0.65,  0.21), new THREE.Vector2(0.58,  0.24),
        new THREE.Vector2(0.46,  0.23), new THREE.Vector2(0.34,  0.18)
      ];
      const tireLathe = new THREE.LatheGeometry(tirePts, 20);
      tireLathe.rotateZ(Math.PI / 2);

      const hoodShape = new THREE.Shape();
      hoodShape.moveTo(-0.71, 0.0); hoodShape.lineTo(-0.71, 0.76);
      hoodShape.quadraticCurveTo(-0.71, 0.99, -0.44, 1.03);
      hoodShape.quadraticCurveTo(0.0, 1.09, 0.44, 1.03);
      hoodShape.quadraticCurveTo(0.71, 0.99, 0.71, 0.76);
      hoodShape.lineTo(0.71, 0.0); hoodShape.closePath();
      const hoodGeo = new THREE.ExtrudeGeometry(hoodShape, { depth: 2.02, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.04, bevelSegments: 3 });
      hoodGeo.translate(0, 1.24, 1.24);

      const fenderShape = new THREE.Shape();
      fenderShape.moveTo(0.0, -0.02); fenderShape.lineTo(0.32, 0.42);
      fenderShape.lineTo(1.78, 0.42); fenderShape.lineTo(1.94, 0.22);
      fenderShape.lineTo(1.94, 0.12); fenderShape.lineTo(1.74, 0.34);
      fenderShape.lineTo(0.36, 0.34); fenderShape.lineTo(0.06, -0.06);
      fenderShape.closePath();
      const fenderGeo = new THREE.ExtrudeGeometry(fenderShape, { depth: 0.62, bevelEnabled: true, bevelThickness: 0.018, bevelSize: 0.018, bevelSegments: 2 });
      fenderGeo.rotateY(-Math.PI / 2);

      const cabShape = new THREE.Shape();
      cabShape.moveTo(-1.06, 0.0); cabShape.lineTo(-1.06, 1.40);
      cabShape.quadraticCurveTo(-1.06, 1.62, -0.78, 1.65);
      cabShape.quadraticCurveTo(0.0, 1.72, 0.78, 1.65);
      cabShape.quadraticCurveTo(1.06, 1.62, 1.06, 1.40);
      cabShape.lineTo(1.06, 0.0); cabShape.closePath();
      const cabGeo = new THREE.ExtrudeGeometry(cabShape, { depth: 1.54, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 3 });
      cabGeo.translate(0, 1.34, -0.34);

      const TUBE_LEN = 3.28, TUBE_R = 0.088;
      const tubeGeo = new THREE.CylinderGeometry(TUBE_R, TUBE_R, TUBE_LEN, 10); tubeGeo.rotateX(Math.PI / 2);
      const rimGeo  = new THREE.CylinderGeometry(TUBE_R * 1.04, TUBE_R * 1.04, 0.06, 10); rimGeo.rotateX(Math.PI / 2);
      const boreGeo = new THREE.CylinderGeometry(TUBE_R * 0.80, TUBE_R * 0.80, 0.05, 8); boreGeo.rotateX(Math.PI / 2);
      const rktNoseGeo = new THREE.ConeGeometry(TUBE_R * 0.64, 0.22, 8); rktNoseGeo.rotateX(Math.PI / 2);
      const fuzeGeo    = new THREE.ConeGeometry(TUBE_R * 0.22, 0.075, 6); fuzeGeo.rotateX(Math.PI / 2);

      this._gradV4Assets = {
        m,
        g: {
          tireLathe,
          lugGeo: new THREE.BoxGeometry(0.21, 0.048, 0.082),
          hoodGeo,
          fenderGeo,
          cabGeo,
          tubeGeo,
          rimGeo,
          boreGeo,
          rktNoseGeo,
          fuzeGeo,
          latchGeo: new THREE.BoxGeometry(0.036, 0.044, 0.065),
          TUBE_LEN,
          TUBE_R
        }
      };
      return this._gradV4Assets;
    }

    // Неподвижные детали группы собираются в одну сетку на материал: вид тот же, а отрисовок десятки вместо сотен
    _bakeStatic(group, keep) {
      group.updateMatrixWorld(true);
      const inv = group.matrixWorld.clone().invert(), byMat = new Map(), m4 = new THREE.Matrix4();
      const walk = (o) => {
        if (o === keep) return;
        if (o.isMesh) {
          const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
          g.applyMatrix4(m4.multiplyMatrices(inv, o.matrixWorld));
          if (!byMat.has(o.material)) byMat.set(o.material, []);
          byMat.get(o.material).push(g);
        }
        o.children.forEach(walk);
      };
      group.children.forEach(walk);
      group.children.slice().forEach((c) => { if (c !== keep) group.remove(c); });
      for (const [mat, list] of byMat) {
        const out = new THREE.BufferGeometry();
        for (const [name, size] of [["position", 3], ["normal", 3], ["uv", 2]]) {
          const arr = new Float32Array(list.reduce((n, g) => n + g.attributes.position.count, 0) * size);
          let at = 0;
          for (const g of list) { arr.set(g.attributes[name].array, at); at += g.attributes.position.count * size; }
          out.setAttribute(name, new THREE.BufferAttribute(arr, size));
        }
        group.add(new THREE.Mesh(out, mat));
      }
    }

    _createMlrsLauncherAt(lat, lon) {
      const preset = window.THREAT_PRESETS && window.THREAT_PRESETS.rocket;
      if (!preset) return null;

      const originXZ = window.latLonToXZ(lat, lon);
      const targetXZ = window.latLonToXZ(preset.targetLatLon[0], preset.targetLatLon[1]);
      const yawToTarget = Math.atan2(targetXZ.x - originXZ.x, targetXZ.z - originXZ.z);

      const groundY = this.getTerrainY(originXZ.x, originXZ.z);
      const basePos = new THREE.Vector3(originXZ.x, groundY + 0.002, originXZ.z);
      const scale = 0.00036;
      const mlrsGroup = new THREE.Group();
      mlrsGroup.position.set(originXZ.x, groundY + 0.002, originXZ.z);

      // Небольшая тёмная грунтовая/тактическая площадка под машиной
      const padGeo = new THREE.CircleGeometry(0.0028, 32);
      padGeo.rotateX(-Math.PI / 2);
      const padMat = new THREE.MeshBasicMaterial({
        color: 0x0f172a,
        alphaMap: softPadAlphaMap(), // мягкий край с шумом, в ноль до края круга
        transparent: true,
        opacity: 0.55,
        depthWrite: false
      });
      const pad = new THREE.Mesh(padGeo, padMat);
      pad.position.y = 0.0002;
      pad.renderOrder = 16;
      mlrsGroup.add(pad);

      // Детализированная модель БМ-21 «Град» (Урал-375Д 6×6) v4
      const { m, g } = this._getGradV4Assets();
      const truck = new THREE.Group();
      truck.rotation.y = yawToTarget;
      truck.scale.setScalar(scale);

      const addBox = (parent, w, h, d, x, y, z, mat, rx = 0, ry = 0, rz = 0) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        mesh.position.set(x, y, z); mesh.rotation.set(rx, ry, rz);
        parent.add(mesh); return mesh;
      };
      const addCyl = (parent, rt, rb, h, x, y, z, mat, seg = 14, rx = 0, rz = 0) => {
        const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
        mesh.position.set(x, y, z); mesh.rotation.set(rx, 0, rz);
        parent.add(mesh); return mesh;
      };
      const addRod = (parent, a, b, r, mat, seg = 8) => {
        const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, a.distanceTo(b), seg), mat);
        mesh.position.copy(a).add(b).multiplyScalar(0.5);
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
        parent.add(mesh); return mesh;
      };

      // 1. Рама шасси (С-профиль), раздатка, карданы, ресиверы, глушитель и 6×6 колёса О-47А с 3D-грунтозацепами
      for (const sx of [-0.46, 0.46]) {
        addBox(truck, 0.13, 0.28, 7.30, sx, 0.96, -0.10, m.chassis);
        addBox(truck, 0.16, 0.035, 7.30, sx, 1.09, -0.10, m.steel);
        addBox(truck, 0.16, 0.035, 7.30, sx, 0.83, -0.10, m.steel);
      }
      for (const cz of [3.2, 1.5, -0.2, -1.8, -3.55]) addBox(truck, 1.04, 0.22, 0.14, 0, 0.96, cz, m.chassis);
      addBox(truck, 0.56, 0.42, 0.70, 0, 0.80, 0.55, m.steel);
      addCyl(truck, 0.055, 0.055, 1.65, 0, 0.72, 1.45, m.steel, 8, Math.PI / 2);
      addCyl(truck, 0.055, 0.055, 3.25, 0, 0.72, -1.10, m.steel, 8, Math.PI / 2);
      addCyl(truck, 0.035, 0.035, 1.85, 0, 0.64, 2.38, m.steel, 8, 0, Math.PI / 2);
      addCyl(truck, 0.145, 0.145, 0.94, 0.66, 0.78, 0.35, m.rust, 12, Math.PI / 2);
      addCyl(truck, 0.045, 0.045, 1.25, 0.66, 0.76, -0.58, m.rust, 8, Math.PI / 2);
      for (const ty of [0.75, 0.93]) addCyl(truck, 0.085, 0.085, 0.82, -0.66, ty, 0.58, m.chassis, 10, Math.PI / 2);

      const buildUralWheel = (ax, az, isSpare = false) => {
        const wg = new THREE.Group();
        if (!isSpare) wg.position.set(ax, 0.68, az);
        const side = isSpare ? 1 : Math.sign(ax);
        wg.add(new THREE.Mesh(g.tireLathe, m.tire));
        const N_LUGS = 20;
        for (let i = 0; i < N_LUGS; i++) {
          const a = (i / N_LUGS) * Math.PI * 2;
          for (const s of [-1, 1]) {
            const ang = a + (s > 0 ? Math.PI / N_LUGS : 0);
            const lug = new THREE.Mesh(g.lugGeo, m.lug);
            lug.position.set(s * 0.11, Math.cos(ang) * 0.665, Math.sin(ang) * 0.665);
            lug.rotation.set(ang, s * 0.38, 0);
            wg.add(lug);
          }
        }
        addCyl(wg, 0.35, 0.35, 0.28, 0, 0, 0, m.darkOlive, 16, 0, Math.PI / 2);
        addCyl(wg, 0.35, 0.31, 0.08, side * 0.14, 0, 0, m.steel, 16, 0, Math.PI / 2);
        addCyl(wg, 0.16, 0.18, 0.36, side * 0.06, 0, 0, m.darkOlive, 12, 0, Math.PI / 2);
        addCyl(wg, 0.095, 0.105, 0.44, side * 0.08, 0, 0, m.chassis, 10, 0, Math.PI / 2);
        addBox(wg, 0.04, 0.16, 0.034, side * 0.26, -0.04, 0.04, m.steel, 0.48, 0, 0);
        for (let n = 0; n < 8; n++) {
          const a = (n / 8) * Math.PI * 2;
          addCyl(wg, 0.017, 0.017, 0.075, side * 0.18, Math.cos(a) * 0.23, Math.sin(a) * 0.23, m.steel, 6, 0, Math.PI / 2);
        }
        if (!isSpare) truck.add(wg);
        return wg;
      };

      for (const az of [2.16, -1.16, -2.62]) {
        addCyl(truck, 0.085, 0.085, 2.12, 0, 0.68, az, m.chassis, 10, 0, Math.PI / 2);
        const diff = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), m.chassis);
        diff.position.set(0, 0.68, az); truck.add(diff);
        for (const bx of [-0.62, 0.62]) addCyl(truck, 0.08, 0.08, 0.14, bx, 0.78, az + 0.16, m.steel, 8, Math.PI / 2);
        buildUralWheel(-1.05, az);
        buildUralWheel( 1.05, az);
      }
      for (const sx of [-0.64, 0.64]) {
        addBox(truck, 0.10, 0.13, 1.38, sx, 0.84, 2.16, m.steel);
        addRod(truck, new THREE.Vector3(sx * 1.08, 0.72, 2.12), new THREE.Vector3(sx * 0.92, 1.18, 2.02), 0.04, m.chassis);
        addBox(truck, 0.13, 0.18, 1.92, sx, 0.84, -1.89, m.steel);
      }

      // Передний бампер, барабан лебёдки со стальным тросом, серьги, номер и нижняя решётка защиты
      addBox(truck, 2.56, 0.28, 0.22, 0, 1.02, 3.60, m.chassis);
      addBox(truck, 2.58, 0.04, 0.24, 0, 1.15, 3.60, m.steel);
      addBox(truck, 2.58, 0.04, 0.24, 0, 0.89, 3.60, m.steel);
      addCyl(truck, 0.14, 0.14, 0.54, 0, 1.03, 3.42, m.cable, 14, 0, Math.PI / 2);
      for (const rx of [-0.18, 0.18]) addCyl(truck, 0.026, 0.026, 0.22, rx, 1.02, 3.72, m.chrome, 8);
      for (const sx of [-0.62, 0.62]) {
        addBox(truck, 0.08, 0.14, 0.22, sx, 1.18, 3.62, m.steel);
        const shackle = new THREE.Mesh(new THREE.TorusGeometry(0.065, 0.018, 6, 12), m.steel);
        shackle.position.set(sx, 0.96, 3.75); shackle.rotation.x = 0.35; truck.add(shackle);
      }
      addBox(truck, 0.44, 0.17, 0.02, -0.82, 1.01, 3.72, m.plate);
      addBox(truck, 1.50, 0.30, 0.06, 0, 0.72, 3.38, m.chassis, 0.40, 0, 0);
      for (let i = -3; i <= 3; i++) addBox(truck, 0.038, 0.32, 0.08, i * 0.21, 0.72, 3.38, m.steel, 0.40, 0, 0);

      // 2. Скульптурный капот Урал-375Д, жабры, решётка радиатора, шильдик «УРАЛ», крылья и клетки защиты фар
      truck.add(new THREE.Mesh(g.hoodGeo, m.olive));
      addBox(truck, 0.055, 0.036, 2.00, 0, 2.31, 2.25, m.darkOlive);
      for (const sx of [-1, 1]) {
        addBox(truck, 0.025, 0.035, 1.96, sx * 0.73, 2.06, 2.25, m.darkOlive);
        for (let i = 0; i < 8; i++) {
          const lz = 1.46 + i * 0.21;
          addBox(truck, 0.035, 0.28, 0.085, sx * 0.72, 1.78, lz, m.bore);
          addBox(truck, 0.036, 0.28, 0.042, sx * 0.742, 1.78, lz + 0.022, m.darkOlive, 0, sx * 0.32, 0);
        }
        for (const hz of [1.54, 2.98]) addBox(truck, 0.055, 0.15, 0.045, sx * 0.735, 1.66, hz, m.chassis);
      }
      addBox(truck, 1.14, 0.74, 0.08, 0, 1.68, 3.27, m.bore);
      for (let i = -4; i <= 4; i++) addBox(truck, 0.044, 0.74, 0.095, i * 0.122, 1.68, 3.29, m.darkOlive);
      addBox(truck, 0.56, 0.11, 0.04, 0, 2.13, 3.30, m.badge);

      for (const sx of [-1, 1]) {
        const fMesh = new THREE.Mesh(g.fenderGeo, m.dusty);
        fMesh.position.set(sx > 0 ? 1.31 : -0.69, 1.24, 1.22);
        truck.add(fMesh);
        addBox(truck, 0.54, 0.40, 0.46, sx * 0.99, 1.40, 2.94, m.olive);
        addCyl(truck, 0.128, 0.138, 0.15, sx * 0.94, 1.38, 3.20, m.chassis, 12, Math.PI / 2);
        addCyl(truck, 0.098, 0.098, 0.05, sx * 0.94, 1.38, 3.265, m.lamp, 12, Math.PI / 2);
        addBox(truck, 0.23, 0.032, 0.13, sx * 0.94, 1.49, 3.27, m.chassis);
        for (const gy of [1.26, 1.36, 1.46, 1.54]) addBox(truck, 0.46, 0.016, 0.016, sx * 1.03, gy, 3.33, m.chassis);
        for (const gx of [0.80, 1.04, 1.26]) {
          addBox(truck, 0.016, 0.30, 0.016, sx * gx, 1.40, 3.33, m.chassis);
          addBox(truck, 0.016, 0.016, 0.18, sx * gx, 1.54, 3.24, m.chassis);
        }
        addCyl(truck, 0.052, 0.052, 0.08, sx * 1.18, 1.46, 3.20, m.amber, 8, Math.PI / 2);
        addBox(truck, 0.04, 0.06, 0.10, sx * 1.31, 1.56, 2.68, m.amber);
        addBox(truck, 0.56, 0.38, 0.04, sx * 1.00, 0.98, 1.24, m.chassis);
      }
      // Огнетушитель и шноркель с воздушным фильтром
      addCyl(truck, 0.075, 0.075, 0.46, -0.82, 1.94, 1.32, m.red, 10);
      addCyl(truck, 0.028, 0.042, 0.08, -0.82, 2.21, 1.32, m.chassis, 8);
      addCyl(truck, 0.115, 0.115, 0.40, 0.96, 1.90, 1.66, m.darkOlive, 12);
      addCyl(truck, 0.058, 0.058, 0.64, 0.96, 2.35, 1.66, m.chassis, 8);
      addCyl(truck, 0.115, 0.095, 0.08, 0.96, 2.69, 1.66, m.chassis, 10);

      // 3. Кабина Урала: откидные бронещитки на лобовых стёклах, люк, петли, номер 214, фара-искатель, антенна
      truck.add(new THREE.Mesh(g.cabGeo, m.olive));
      addBox(truck, 2.18, 0.025, 1.58, 0, 2.84, 0.44, m.darkOlive);
      addBox(truck, 0.56, 0.06, 0.46, 0.18, 3.06, 0.42, m.darkOlive);
      for (const lx of [-0.28, 0, 0.28]) addCyl(truck, 0.036, 0.042, 0.065, lx, 3.07, 1.04, m.amber, 8);
      for (const wx of [-0.45, 0.45]) {
        addBox(truck, 0.84, 0.54, 0.05, wx, 2.46, 1.25, m.chassis, -0.12, 0, 0);
        addBox(truck, 0.78, 0.48, 0.055, wx, 2.46, 1.255, m.glass, -0.12, 0, 0);
        addBox(truck, 0.020, 0.30, 0.022, wx - 0.12, 2.38, 1.29, m.chassis, -0.12, 0, 0.24);
        addBox(truck, 0.82, 0.045, 0.48, wx, 2.86, 1.48, m.darkOlive, -0.22, 0, 0);
        addBox(truck, 0.80, 0.055, 0.04, wx, 2.80, 1.25, m.steel);
        addRod(truck, new THREE.Vector3(wx + (wx < 0 ? -0.36 : 0.36), 2.52, 1.26), new THREE.Vector3(wx + (wx < 0 ? -0.36 : 0.36), 2.84, 1.56), 0.012, m.steel);
      }
      addBox(truck, 0.075, 0.56, 0.08, 0, 2.46, 1.25, m.olive, -0.12, 0, 0);
      for (const sx of [-1, 1]) {
        addBox(truck, 0.05, 0.50, 0.94, sx * 1.09, 2.44, 0.44, m.chassis);
        addBox(truck, 0.055, 0.44, 0.88, sx * 1.095, 2.44, 0.44, m.glass);
        addBox(truck, 0.06, 0.46, 0.032, sx * 1.098, 2.44, 0.68, m.chassis);
        addBox(truck, 0.022, 0.032, 1.48, sx * 1.11, 2.04, 0.42, m.darkOlive);
        addBox(truck, 0.022, 1.26, 0.02, sx * 1.11, 2.04, -0.10, m.chassis);
        addBox(truck, 0.022, 1.26, 0.02, sx * 1.11, 2.04,  0.96, m.chassis);
        for (const hy of [1.62, 2.08]) addBox(truck, 0.05, 0.09, 0.06, sx * 1.12, hy, 0.94, m.darkOlive);
        addBox(truck, 0.045, 0.038, 0.16, sx * 1.125, 1.92, 0.06, m.chassis);
        addCyl(truck, 0.016, 0.016, 0.44, sx * 1.155, 2.04, -0.22, m.chassis, 6);
        const stPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.28), m.stencil);
        stPlane.position.set(sx * 1.125, 1.72, 0.42);
        stPlane.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
        truck.add(stPlane);
        addBox(truck, 0.055, 0.30, 0.16, sx * 1.35, 2.44, 0.94, m.chassis);
        addBox(truck, 0.26, 0.024, 0.024, sx * 1.22, 2.57, 0.94, m.chassis);
        addBox(truck, 0.26, 0.024, 0.024, sx * 1.22, 2.31, 0.94, m.chassis);
        addBox(truck, 0.36, 0.045, 0.58, sx * 1.04, 1.02, 0.42, m.steel);
        addBox(truck, 0.03, 0.32, 0.04, sx * 1.06, 1.18, 0.18, m.steel);
        addBox(truck, 0.03, 0.32, 0.04, sx * 1.06, 1.18, 0.66, m.steel);
      }
      addBox(truck, 0.92, 0.38, 0.05, 0, 2.46, -0.36, m.chassis);
      addBox(truck, 0.86, 0.32, 0.055, 0, 2.46, -0.365, m.glass);
      addCyl(truck, 0.105, 0.078, 0.15, -1.16, 2.68, 1.16, m.chassis, 12, Math.PI / 2);
      addCyl(truck, 0.088, 0.088, 0.04, -1.16, 2.68, 1.235, m.lamp, 12, Math.PI / 2);
      addCyl(truck, 0.035, 0.04, 0.12, 1.02, 2.94, -0.28, m.steel, 8);
      addCyl(truck, 0.011, 0.022, 1.95, 1.02, 3.92, -0.28, m.chassis, 6);

      // Запасное колесо, 2 канистры 20 л и сапёрная лопата за кабиной
      const spare = buildUralWheel(0, 0, true);
      spare.scale.setScalar(0.90);
      spare.position.set(-0.54, 1.98, -0.72);
      spare.rotation.y = Math.PI / 2;
      truck.add(spare);
      addBox(truck, 0.08, 0.96, 0.08, -0.54, 1.72, -0.46, m.steel);
      for (const jz of [-0.66, -0.88]) {
        addBox(truck, 0.36, 0.48, 0.17, 0.72, 1.82, jz, m.darkOlive);
        addBox(truck, 0.16, 0.06, 0.04, 0.72, 2.09, jz, m.darkOlive);
        addCyl(truck, 0.028, 0.028, 0.06, 0.82, 2.08, jz, m.steel, 8);
      }
      addCyl(truck, 0.02, 0.02, 0.88, -0.96, 2.02, -0.42, m.wood, 6);
      addBox(truck, 0.22, 0.28, 0.025, -0.96, 1.56, -0.42, m.steel);

      // 4. Топливный бак, ящики, задняя платформа, фонари и винтовые домкраты-аутригеры
      addBox(truck, 0.56, 0.50, 1.18, -0.96, 1.18, -0.22, m.darkOlive);
      addCyl(truck, 0.048, 0.048, 0.08, -1.06, 1.47, 0.16, m.steel, 8);
      for (const sz of [-0.54, -0.22, 0.10]) addBox(truck, 0.59, 0.53, 0.04, -0.96, 1.18, sz, m.chassis);
      addBox(truck, 0.54, 0.46, 0.98, 0.96, 1.18, -0.22, m.darkOlive);
      addBox(truck, 2.30, 0.14, 3.18, 0, 1.56, -2.06, m.darkOlive);
      for (const sx of [-1, 1]) {
        addBox(truck, 0.64, 0.07, 2.98, sx * 1.05, 1.52, -1.92, m.dusty);
        addBox(truck, 0.04, 0.14, 2.98, sx * 1.36, 1.48, -1.92, m.darkOlive);
        addBox(truck, 0.58, 0.48, 0.045, sx * 1.05, 1.24, -3.40, m.chassis);
      }
      addBox(truck, 1.54, 0.26, 0.14, 0, 1.02, -3.62, m.chassis);
      for (const sx of [-0.56, 0.56]) {
        addCyl(truck, 0.052, 0.052, 0.07, sx, 1.04, -3.70, m.red, 8, Math.PI / 2);
        addCyl(truck, 0.042, 0.042, 0.06, sx * 0.76, 1.04, -3.70, m.amber, 8, Math.PI / 2);
      }
      for (const sx of [-0.78, 0.78]) {
        addCyl(truck, 0.072, 0.072, 0.66, sx, 1.00, -3.55, m.darkOlive, 10);
        addCyl(truck, 0.044, 0.044, 0.46, sx, 0.62, -3.55, m.chrome, 8);
        addBox(truck, 0.28, 0.055, 0.28, sx, 0.39, -3.55, m.chassis);
        addBox(truck, 0.20, 0.03, 0.03, sx + Math.sign(sx) * 0.10, 1.26, -3.55, m.steel);
      }

      // 5. Артиллерийская тумба 2Б5, уравновешиватели, рабочее место наводчика (ПГ-1М, маховики, 9В370) и пакет 40 труб
      addCyl(truck, 0.88, 0.96, 0.14, 0, 1.66, -2.02, m.steel, 20);
      addCyl(truck, 0.74, 0.84, 0.38, 0, 1.90, -2.02, m.darkOlive, 18);
      addBox(truck, 1.54, 0.54, 1.38, 0, 2.28, -2.02, m.olive);
      for (const sx of [-0.94, 0.94]) addBox(truck, 0.14, 0.88, 0.94, sx, 2.50, -2.02, m.darkOlive);
      for (const sx of [-0.74, 0.74]) {
        addRod(truck, new THREE.Vector3(sx, 1.92, -1.52), new THREE.Vector3(sx, 2.56, -1.04), 0.068, m.darkOlive, 10);
        addRod(truck, new THREE.Vector3(sx, 2.52, -1.07), new THREE.Vector3(sx, 2.94, -0.78), 0.036, m.chrome, 8);
      }
      addBox(truck, 0.38, 0.05, 0.36, -1.24, 2.02, -2.05, m.chassis);
      addBox(truck, 0.05, 0.34, 0.32, -1.42, 2.20, -2.05, m.chassis);
      addBox(truck, 0.30, 0.04, 0.28, -1.22, 1.66, -2.05, m.steel);
      addCyl(truck, 0.038, 0.038, 0.56, -1.16, 2.74, -2.26, m.steel, 8);
      addBox(truck, 0.14, 0.19, 0.16, -1.16, 3.06, -2.26, m.chassis);
      addCyl(truck, 0.036, 0.036, 0.14, -1.16, 3.08, -2.14, m.glass, 8, Math.PI / 2);
      for (const [hy, hz] of [[2.38, -1.78], [2.14, -2.18]]) {
        const wr = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.022, 6, 16), m.steel);
        wr.rotation.y = Math.PI / 2; wr.position.set(-1.12, hy, hz); truck.add(wr);
        addBox(truck, 0.02, 0.30, 0.02, -1.12, hy, hz, m.steel);
        addBox(truck, 0.02, 0.02, 0.30, -1.12, hy, hz, m.steel);
        addCyl(truck, 0.016, 0.016, 0.10, -1.18, hy + 0.15, hz, m.chassis, 6, 0, Math.PI / 2);
      }
      addBox(truck, 0.20, 0.26, 0.24, -1.06, 2.28, -2.44, m.chassis);
      addRod(truck, new THREE.Vector3(-1.02, 2.18, -2.44), new THREE.Vector3(-0.72, 1.68, -1.20), 0.024, m.chassis, 6);

      // Пакет из 40 направляющих (4 ряда × 10 стволов) с 122-мм снарядами и задними стопорами
      const podGroup = new THREE.Group();
      podGroup.position.set(0, 2.76, -1.96);
      podGroup.rotation.x = -0.68; // +Z пакета смотрит вперёд и вверх под углом ~39°

      const tubeLen = g.TUBE_LEN;
      const tubeR = g.TUBE_R;
      const tubeLocalMuzzles = [];
      for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 10; col++) {
          const tx = (col - 4.5) * 0.200;
          const ty = (row - 1.5) * 0.200;
          const tMesh = new THREE.Mesh(g.tubeGeo, m.olive);
          tMesh.position.set(tx, ty, 0.18);
          const fRim = new THREE.Mesh(g.rimGeo, m.muzzleRim);
          fRim.position.set(tx, ty, 0.18 + tubeLen * 0.5 - 0.02);
          const fBore = new THREE.Mesh(g.boreGeo, m.bore);
          fBore.position.set(tx, ty, 0.18 + tubeLen * 0.5 + 0.005);
          const rNose = new THREE.Mesh(g.rktNoseGeo, m.rocketBody);
          rNose.position.set(tx, ty, 0.18 + tubeLen * 0.5 - 0.10);
          const rFuze = new THREE.Mesh(g.fuzeGeo, m.fuze);
          rFuze.position.set(tx, ty, 0.18 + tubeLen * 0.5 + 0.025);
          const rRim = new THREE.Mesh(g.rimGeo, m.muzzleRim);
          rRim.position.set(tx, ty, 0.18 - tubeLen * 0.5 + 0.02);
          const rBore = new THREE.Mesh(g.boreGeo, m.bore);
          rBore.position.set(tx, ty, 0.18 - tubeLen * 0.5 - 0.01);
          const latch = new THREE.Mesh(g.latchGeo, m.steel);
          latch.position.set(tx, ty + tubeR * 0.92, 0.18 - tubeLen * 0.5 - 0.01);
          podGroup.add(tMesh, fRim, fBore, rNose, rFuze, rRim, rBore, latch);

          tubeLocalMuzzles.push(new THREE.Vector3(tx, ty, 0.18 + tubeLen * 0.5 + 0.12));
        }
      }
      for (const bz of [-1.18, -0.34, 0.52, 1.32]) {
        addBox(podGroup, 2.14, 0.06, 0.12, 0,  0.42, bz, m.darkOlive);
        addBox(podGroup, 2.14, 0.06, 0.12, 0, -0.42, bz, m.darkOlive);
        addBox(podGroup, 0.06, 0.88, 0.12, -1.05, 0, bz, m.darkOlive);
        addBox(podGroup, 0.06, 0.88, 0.12,  1.05, 0, bz, m.darkOlive);
      }
      for (const sx of [-1.07, 1.07]) {
        addBox(podGroup, 0.048, 0.095, 2.66, sx,  0.22, 0.08, m.olive);
        addBox(podGroup, 0.048, 0.095, 2.66, sx, -0.22, 0.08, m.olive);
      }
      addBox(podGroup, 2.10, 0.12, 2.58, 0, -0.50, -0.02, m.darkOlive);
      addBox(podGroup, 1.92, 0.065, 1.24, 0, -0.68, 0.72, m.steel, 0.22, 0, 0);
      for (const sx of [-0.70, 0.70]) {
        const arc = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.048, 6, 14, Math.PI * 0.46), m.steel);
        arc.rotation.y = Math.PI / 2; arc.rotation.z = -Math.PI * 0.72;
        arc.position.set(sx, -0.45, -0.22); podGroup.add(arc);
      }

      truck.add(podGroup);
      this._bakeStatic(podGroup);
      this._bakeStatic(truck, podGroup);
      truck.traverse((c) => {
        c.renderOrder = 18;
      });
      mlrsGroup.add(truck);
      this.scene.add(mlrsGroup);

      // Вычисляем точные мировые координаты среза пакета и вектор пуска
      mlrsGroup.updateMatrixWorld(true);
      const muzzlePos = podGroup.localToWorld(new THREE.Vector3(0, 0.15, 0.18 + tubeLen * 0.5 + 0.12));
      const p0 = podGroup.localToWorld(new THREE.Vector3(0, 0, 0));
      const p1 = podGroup.localToWorld(new THREE.Vector3(0, 0, 1));
      const launchDir = p1.sub(p0).normalize();

      const launcher = {
        id: 'tl_' + (++this.launcherIdCounter),
        kind: 'rocket',
        lat,
        lon,
        locationName: this._guessLocationName(lat, lon),
        root: mlrsGroup,
        rig: truck,
        podGroup,
        tubeLocalMuzzles,
        tubeIndex: 0,
        basePos,
        muzzlePos,
        launchDir,
        yaw: yawToTarget
      };
      this.mlrsLaunchers.push(launcher);
      if (this.threatLauncherMarkersGroup) {
        this._createThreatLauncherMarker('rocket', launcher);
      }
      return launcher;
    }

    _getNextMlrsMuzzlePos(launcher) {
      if (!launcher || !launcher.podGroup || !launcher.tubeLocalMuzzles.length) {
        return new THREE.Vector3(0, 0.04, 0);
      }
      // Берём по очереди верхние ряды стволов (ряды 3 и 2), чтобы каждый снаряд вылетал из своего ствола!
      const idx = 20 + (launcher.tubeIndex % 20);
      launcher.tubeIndex += 1;
      launcher.root.updateMatrixWorld(true);
      return launcher.podGroup.localToWorld(launcher.tubeLocalMuzzles[idx].clone());
    }

    // Постоянные детализированные 3D-пусковые установки «Шахаб-3» (тягач + 4-осный полуприцеп + вертикальная стрела)
    _buildShahabLaunchers() {
      this.shahabLaunchers = { ballisticSpace: [], ballisticMid: [] };
      ['ballisticSpace', 'ballisticMid'].forEach((presetKey) => {
        const preset = window.THREAT_PRESETS && window.THREAT_PRESETS[presetKey];
        if (!preset) return;
        this._createShahabLauncherAt(presetKey, preset.originLatLon[0], preset.originLatLon[1]);
      });
    }

    _createShahabLauncherAt(presetKey, lat, lon) {
      const preset = window.THREAT_PRESETS && window.THREAT_PRESETS[presetKey];
      if (!preset) return null;

      const originXZ = window.latLonToXZ(lat, lon);
      const targetXZ = window.latLonToXZ(preset.targetLatLon[0], preset.targetLatLon[1]);
      const yawToTarget = Math.atan2(targetXZ.x - originXZ.x, targetXZ.z - originXZ.z);

      const groundY = this.getTerrainY(originXZ.x, originXZ.z);
      const scale = 0.00042;
      const root = new THREE.Group();
      root.position.set(originXZ.x, groundY + 0.002, originXZ.z);

        // Бетонная/тактическая стартовая площадка под тягачом
        const padGeo = new THREE.CircleGeometry(0.0044, 36);
        padGeo.rotateX(-Math.PI / 2);
        const padMat = new THREE.MeshBasicMaterial({
          color: 0x0f172a,
          alphaMap: softPadAlphaMap(), // мягкий край с шумом, в ноль до края круга
          transparent: true,
          opacity: 0.58,
          depthWrite: false
        });
        const pad = new THREE.Mesh(padGeo, padMat);
        pad.position.y = 0.0002;
        pad.renderOrder = 16;
        root.add(pad);

        // Тягач, полуприцеп, стрела и пусковой стол — в shahab3-model.js
        const tel = new THREE.Group();
        tel.rotation.y = yawToTarget;
        tel.scale.setScalar(scale);
        window.Shahab3Model.addLauncher(this, tel);

        tel.traverse((c) => {
          c.renderOrder = 18;
        });
        root.add(tel);
        this.scene.add(root);

        root.updateMatrixWorld(true);
        const launchPos = tel.localToWorld(new THREE.Vector3(0, window.Shahab3Model.launchY(presetKey), -4.45));
        const basePadPos = tel.localToWorld(new THREE.Vector3(0, 0, -4.45));

        const launcher = {
          id: 'tl_' + (++this.launcherIdCounter),
          kind: presetKey,
          lat,
          lon,
          locationName: this._guessLocationName(lat, lon),
          root,
          rig: tel,
          basePos: new THREE.Vector3(originXZ.x, 0, originXZ.z),
          basePadPos,
          launchPos,
          yaw: yawToTarget
        };
        window.Shahab3Model.park(this, launcher, preset.modelType); // ракета стоит на столе до пуска
        if (!this.shahabLaunchers[presetKey]) this.shahabLaunchers[presetKey] = [];
        this.shahabLaunchers[presetKey].push(launcher);
        if (this.threatLauncherMarkersGroup) {
          this._createThreatLauncherMarker(presetKey, launcher);
        }
        return launcher;
    }

    // 3D-пусковые установки / площадки для БПЛА Shahed-136 и крылатых ракет «Сумар»
    _buildPadLaunchers() {
      this.padLaunchers = { drone: [], cruise: [] };
      ['drone', 'cruise'].forEach((presetKey) => {
        const preset = window.THREAT_PRESETS && window.THREAT_PRESETS[presetKey];
        if (!preset) return;
        this._createPadLauncherAt(presetKey, preset.originLatLon[0], preset.originLatLon[1]);
      });
    }

    _createPadLauncherAt(presetKey, lat, lon) {
      const preset = window.THREAT_PRESETS && window.THREAT_PRESETS[presetKey];
      if (!preset) return null;

      const originXZ = window.latLonToXZ(lat, lon);
      const targetXZ = window.latLonToXZ(preset.targetLatLon[0], preset.targetLatLon[1]);
      const yawToTarget = Math.atan2(targetXZ.x - originXZ.x, targetXZ.z - originXZ.z);

      const groundY = this.getTerrainY(originXZ.x, originXZ.z);
      const scale = 0.00036;
      const root = new THREE.Group();
      root.position.set(originXZ.x, groundY + 0.002, originXZ.z);

      const padGeo = new THREE.CircleGeometry(presetKey === 'cruise' ? 0.0034 : 0.0028, 28);
      padGeo.rotateX(-Math.PI / 2);
      const pad = new THREE.Mesh(
        padGeo,
        new THREE.MeshBasicMaterial({
          color: 0x0f172a,
          alphaMap: softPadAlphaMap(), // мягкий край с шумом, в ноль до края круга
          transparent: true,
          opacity: 0.55,
          depthWrite: false
        })
      );
      pad.position.y = 0.0000025;
      pad.renderOrder = 16;
      const ground = new THREE.Group(); // стоит на плитке карты и наклонён по рельефу, см. FlyerModels.settle
      ground.add(pad);

      const rig = new THREE.Group();
      rig.rotation.y = yawToTarget;
      rig.scale.setScalar(scale);

      // Белый пикап с направляющими для «Шахеда» или трёхосный грузовик с фермой для «Сумара» — в flyer-models.js
      window.FlyerModels.addLauncher(this, rig, presetKey === 'drone' ? 'uav' : 'cruise');
      const launchLocal = window.FlyerModels.launchLocal(presetKey);
      const launchDir = window.FlyerModels.launchDir(presetKey, yawToTarget);

      rig.traverse((c) => {
        c.renderOrder = 18;
      });
      ground.add(rig);
      root.add(ground);
      this.scene.add(root);
      root.updateMatrixWorld(true);

      // ВАЖНО: передаём .clone(), чтобы localToWorld НЕ перезаписывал локальный вектор launchLocal!
      const launchPos = rig.localToWorld(launchLocal.clone());
      const launcher = {
        id: 'tl_' + (++this.launcherIdCounter),
        kind: presetKey,
        lat,
        lon,
        locationName: this._guessLocationName(lat, lon),
        root,
        ground,
        rig,
        launchLocal,
        basePos: new THREE.Vector3(originXZ.x, groundY + 0.002, originXZ.z),
        launchPos,
        launchDir,
        yaw: yawToTarget
      };
      window.FlyerModels.park(this, launcher); // изделие стоит на направляющих до пуска
      if (!this.padLaunchers[presetKey]) this.padLaunchers[presetKey] = [];
      this.padLaunchers[presetKey].push(launcher);
      if (this.threatLauncherMarkersGroup) {
        this._createThreatLauncherMarker(presetKey, launcher);
      }
      return launcher;
    }

    // Тактические маркеры-точки всех пусковых установок угроз на карте (кнопка «🎯 ПУ»)
    _buildThreatLauncherMarkers() {
      this.threatLauncherMarkersGroup = new THREE.Group();
      this.threatLauncherMarkersGroup.visible = this.showThreatLauncherMarkers;
      this.threatLauncherMarkers = [];
      this.scene.add(this.threatLauncherMarkersGroup);

      (this.mlrsLaunchers || []).forEach((l) => this._createThreatLauncherMarker('rocket', l));
      Object.entries(this.shahabLaunchers || {}).forEach(([k, list]) => {
        (list || []).forEach((l) => this._createThreatLauncherMarker(k, l));
      });
      Object.entries(this.padLaunchers || {}).forEach(([k, list]) => {
        (list || []).forEach((l) => this._createThreatLauncherMarker(k, l));
      });
    }

    _createThreatLauncherMarker(presetKey, launcher) {
      const preset = window.THREAT_PRESETS && window.THREAT_PRESETS[presetKey];
      if (!preset || !launcher) return;
      // Гарантируем, что ВСЕ 3D-установки ПУ и ПВО рисуются ПОСЛЕ тайлов карты (renderOrder = 22, transparent = true)
      // и НИКОГДА не перекрываются слоем тайлов земли!
      const ensureGroundUnitOnTop = (obj) => {
        if (!obj) return;
        obj.traverse((c) => {
          if (c.isMesh) {
            c.renderOrder = 22;
            if (c.material && !c.material.transparent) {
              c.material = c.material.clone();
              c.material.transparent = true;
              c.material.opacity = 1;
              c.material.depthTest = true;
              c.material.depthWrite = true;
            }
          }
        });
      };
      this._ensureGroundUnitOnTop = ensureGroundUnitOnTop;

      const bp = launcher.basePos || window.latLonToXZ(launcher.lat, launcher.lon);
      if (launcher.root) ensureGroundUnitOnTop(launcher.root);
      const groundY = Number.isFinite(bp.y) ? bp.y : this.getTerrainY(bp.x, bp.z);
      const group = new THREE.Group();
      // Точка ПУ стоит прямо над визуальной 3D-установкой (без лишнего парения в воздухе!)
      group.position.set(bp.x, groundY + 0.006, bp.z);

      const ptGeo = new THREE.BufferGeometry();
      ptGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
      const outerPt = new THREE.Points(
        ptGeo,
        new THREE.PointsMaterial({ map: dotMap(), alphaTest: 0.35, transparent: true,
          color: preset.colorHex,
          size: 10,
          sizeAttenuation: false,
          transparent: true,
          opacity: 0.92,
          depthWrite: false
        })
      );
      outerPt.renderOrder = 25;

      const coreGeo = new THREE.BufferGeometry();
      coreGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
      const corePt = new THREE.Points(
        coreGeo,
        new THREE.PointsMaterial({ map: dotMap(), alphaTest: 0.35, transparent: true,
          color: 0xffffff,
          size: 4,
          sizeAttenuation: false,
          transparent: true,
          opacity: 0.95,
          depthWrite: false
        })
      );
      corePt.renderOrder = 26;

      const loc = this._guessLocationName(launcher.lat, launcher.lon);
      const label = makeLabelSprite(`🎯 ${preset.label} · ${loc}`, preset.color);
      label.renderOrder = 26;
      group.add(outerPt, corePt, label);

      this.threatLauncherMarkersGroup.add(group);
      // точка и подпись вместе стоят над моделью и рисуются поверх неё
      outerPt.material.depthTest = corePt.material.depthTest = false;
      this.threatLauncherMarkers.push({ group, label, presetKey, launcher });
    }

    // Габариты модели установки в мире. Пересчёт не чаще раза в полсекунды: у ПУ поднимается стрела и уходит ракета
    unitBox(model) {
      const cache = this._unitBoxes || (this._unitBoxes = new WeakMap());
      const now = performance.now();
      let c = cache.get(model);
      if (!c) cache.set(model, (c = { box: new THREE.Box3(), at: -1e9 }));
      if (now - c.at > 500) {
        c.at = now;
        c.box.setFromObject(model);
      }
      return c.box;
    }

    // Метка установки: точка прямо под названием, обе выше верхнего края модели на экране и не заходят на неё.
    // Издалека модель меньше пикселя, и точка стоит ровно на месте установки
    _placeUnitMarker(group, label, model) {
      const cam = this.camera;
      const T = this._mkTmp || (this._mkTmp = { r: new THREE.Vector3(), u: new THREE.Vector3(), f: new THREE.Vector3(), o: new THREE.Vector3(), p: new THREE.Vector3() });
      cam.matrixWorld.extractBasis(T.r, T.u, T.f);
      T.o.copy(group.position).sub(cam.position);
      const dist = Math.max(0.01, T.o.length());
      const labelH = dist * 0.02;
      const depth = -T.o.dot(T.f);
      const base = T.o.dot(T.u);
      let lift = 0;
      let low = 0;
      if (model && dist < 3 && depth > 0) {
        const { min, max } = this.unitBox(model);
        for (let i = 0; i < 8; i++) {
          T.p.set(i & 1 ? max.x : min.x, i & 2 ? max.y : Math.max(min.y, group.position.y), i & 4 ? max.z : min.z).sub(cam.position);
          const d = -T.p.dot(T.f);
          if (d <= depth * 0.2) continue;
          const up = (T.p.dot(T.u) / d) * depth - base;
          lift = Math.max(lift, up);
          low = Math.min(low, up);
        }
      }
      const gap = labelH * 0.6 * Math.min(1, lift / labelH);
      // Вплотную верх модели уходит за край экрана: тогда метка встаёт под установкой, а не пропадает
      const half = depth * Math.tan((cam.fov * Math.PI) / 360);
      if (base < half && base + lift + gap + labelH * 1.6 > half) lift = Math.max(low - gap - labelH * 2.1, -half - base + labelH * 0.5) - gap;
      const [outerPt, corePt] = group.children;
      outerPt.position.copy(T.u).multiplyScalar(lift + gap);
      corePt.position.copy(outerPt.position);
      label.position.copy(T.u).multiplyScalar(lift + gap + labelH);
      label.scale.set(labelH * (label.userData.aspect || 3.2), labelH, 1);
    }

    setShowThreatLauncherMarkers(val) {
      this.showThreatLauncherMarkers = !!val;
      if (this.threatLauncherMarkersGroup) {
        this.threatLauncherMarkersGroup.visible = this.showThreatLauncherMarkers;
      }
    }

    _getThreatLauncherCounts() {
      return {
        drone: (this.padLaunchers && this.padLaunchers.drone ? this.padLaunchers.drone.length : 1),
        rocket: (this.mlrsLaunchers ? this.mlrsLaunchers.length : 1),
        cruise: (this.padLaunchers && this.padLaunchers.cruise ? this.padLaunchers.cruise.length : 1),
        ballisticMid: (this.shahabLaunchers && this.shahabLaunchers.ballisticMid ? this.shahabLaunchers.ballisticMid.length : 1),
        ballisticSpace: (this.shahabLaunchers && this.shahabLaunchers.ballisticSpace ? this.shahabLaunchers.ballisticSpace.length : 1)
      };
    }

    // Размещение новой пусковой установки ЛЮБОГО из 5 видов оружия кликом в произвольной точке карты
    addLauncherAt(presetKey, lat, lon) {
      const preset = window.THREAT_PRESETS && window.THREAT_PRESETS[presetKey];
      if (!preset) return 0;

      let launcher = null;
      if (presetKey === 'rocket') {
        launcher = this._createMlrsLauncherAt(lat, lon);
      } else if (presetKey === 'ballisticSpace' || presetKey === 'ballisticMid') {
        launcher = this._createShahabLauncherAt(presetKey, lat, lon);
      } else if (presetKey === 'drone' || presetKey === 'cruise') {
        launcher = this._createPadLauncherAt(presetKey, lat, lon);
      }

      const counts = this._getThreatLauncherCounts();
      const count = counts[presetKey] || 1;
      const loc = this._guessLocationName(lat, lon);

      if (launcher) {
        if (this.autoFlyToLauncher) {
          this._focusOnLauncher(launcher);
        }
        this._log(
          `➕ НОВАЯ ПУ: ${preset.label} (#${count})`,
          `${loc} (${lat.toFixed(2)}°N, ${lon.toFixed(2)}°E)`,
          preset.color
        );
      }
      if (this.callbacks.onThreatLaunchersChange) {
        this.callbacks.onThreatLaunchersChange(counts, this.getAllThreatLaunchers());
      }
      return launcher;
    }

    // Добавление новой пусковой установки в той же стране/районе (РСЗО, Баллистика атм., Шахаб-3 космос)
    addLauncher(presetKey) {
      let launcher = null;
      let count = 1;
      let title = 'Новая ПУ';
      let detail = '';
      let color = '#22c55e';

      if (presetKey === 'rocket') {
        const mlrsSites = [
          [31.53, 34.48, 'Северная Газа'],
          [31.53, 35.10, 'Иудея (район Хеврона)'],
          [32.22, 35.26, 'Самария (район Шхема)'],
          [31.90, 35.20, 'Иудея (район Рамаллы)'],
          [31.55, 34.50, 'Северная Газа (Бейт-Ханун)'],
          [32.31, 35.03, 'Самария (район Тулькарма)'],
          [31.70, 35.20, 'Иудея (район Вифлеема)'],
          [31.49, 34.44, 'Газа (центр)']
        ];
        const idx = Math.max(0, this.mlrsLaunchers.length - 1);
        const site = mlrsSites[idx % mlrsSites.length];
        const jitter = idx >= mlrsSites.length ? 0.03 : 0;
        const lat = site[0] + (Math.random() - 0.5) * jitter;
        const lon = site[1] + (Math.random() - 0.5) * jitter;
        launcher = this._createMlrsLauncherAt(lat, lon);
        count = this.mlrsLaunchers.length;
        title = `➕ Новая ПУ РСЗО (#${count})`;
        detail = `${site[2]} · БМ-21 «Град» (${lat.toFixed(2)}°N, ${lon.toFixed(2)}°E)`;
        color = '#38bdf8';
      } else if (presetKey === 'ballisticSpace') {
        const iranSites = [
          [32.65, 51.68, 'Исфахан'],
          [34.31, 47.06, 'Керманшах'],
          [29.62, 52.53, 'Шираз'],
          [38.08, 46.29, 'Тебриз'],
          [35.57, 53.39, 'Семнан'],
          [34.09, 49.69, 'Арак'],
          [31.89, 54.36, 'Йезд']
        ];
        const idx = (this.shahabLaunchers.ballisticSpace || []).length - 1;
        const site = iranSites[idx % iranSites.length];
        const jitter = idx >= iranSites.length ? 0.55 : 0;
        const lat = site[0] + (Math.random() - 0.5) * jitter;
        const lon = site[1] + (Math.random() - 0.5) * jitter;
        launcher = this._createShahabLauncherAt('ballisticSpace', lat, lon);
        count = this.shahabLaunchers.ballisticSpace.length;
        title = `➕ Новая ПУ Шахаб-3 (#${count})`;
        detail = `Иран · ${site[2]} (${lat.toFixed(2)}°N, ${lon.toFixed(2)}°E)`;
        color = '#fb7185';
      } else if (presetKey === 'ballisticMid') {
        const iraqSites = [
          [33.42, 43.30, 'Эр-Рамади'],
          [32.62, 42.10, 'Эль-Анбар'],
          [34.15, 42.38, 'Хадита'],
          [33.80, 40.90, 'Эль-Кайм'],
          [32.95, 43.80, 'Кербела']
        ];
        const idx = (this.shahabLaunchers.ballisticMid || []).length - 1;
        const site = iraqSites[idx % iraqSites.length];
        const jitter = idx >= iraqSites.length ? 0.45 : 0;
        const lat = site[0] + (Math.random() - 0.5) * jitter;
        const lon = site[1] + (Math.random() - 0.5) * jitter;
        launcher = this._createShahabLauncherAt('ballisticMid', lat, lon);
        count = this.shahabLaunchers.ballisticMid.length;
        title = `➕ Новая ПУ Баллистики (#${count})`;
        detail = `Ирак · ${site[2]} (${lat.toFixed(2)}°N, ${lon.toFixed(2)}°E)`;
        color = '#f59e0b';
      }

      if (launcher) {
        if (this.autoFlyToLauncher) {
          this._focusOnLauncher(launcher);
        }
        this._log(title, detail, color);
      }
      return count;
    }

    setAutoFlyToLauncher(val) {
      this.autoFlyToLauncher = !!val;
    }

    setCinematicIntercept(val) {
      this.cinematicIntercept = !!val;
      if (!this.cinematicIntercept) {
        if (this._dolly) this._dolly.on = false;
        this.slowMoHoldTimer = 0;
        this.slowMoFocusPos = null;
        this.savedCamBeforeSlowMo = null;
        this.slowMoUserAim = this.slowMoFromFollow = false;
        this.slowMoYaw = null;
      }
    }

    setShowDebris(val) {
      this.showDebris = !!val;
    }

    setShowDots(val) {
      this.showDots = !!val;
    }

    setSoundEnabled(val) {
      this.soundEnabled = !!val;
      if (this.audioCtx) {
        // Общий выход: выключение глушит всё сразу, вместе с уже звучащими хлопками и раскатами
        const t = this.audioCtx.currentTime;
        this.audioOut.gain.cancelScheduledValues(t);
        this.audioOut.gain.setTargetAtTime(this.soundEnabled ? 1 : 0, t, 0.02);
        if (this.soundEnabled) {
          if (this.interceptAudio) this.interceptAudio.clear(); // взрывы, случившиеся без звука, не догоняют
          if (this.uavImpactAudio) this.uavImpactAudio.clear();
          if (this.cruiseImpactAudio) this.cruiseImpactAudio.clear();
          if (this.ballisticImpactAudio) this.ballisticImpactAudio.clear();
          if (this.stageImpactAudio) this.stageImpactAudio.clear();
          this._wakeAudio();
        }
      }
      if (!this.soundEnabled && this.audioCtx) {
        if (this.rocketAudio) {
          this.rocketAudio.masterGain.gain.setTargetAtTime(0, this.audioCtx.currentTime, 0.08);
        }
        if (this.uavAudio) {
          this.uavAudio.masterGain.gain.setTargetAtTime(0, this.audioCtx.currentTime, 0.08);
        }
        this._stopTrailerMusic();
      } else if (this.soundEnabled && this.trailerRunning) {
        this._startTrailerMusic();
      }
    }

    // Кинематографичный драматический саундтрек (своя прогрессия, без записей и чужих мелодий: струнный ансамбль + фортепианный арпеджио + таико + концертный ревербератор)
    _startTrailerMusic() {
      if (!this.soundEnabled || this._trailerMusic) return;
      this._ensureRocketAudio();
      const ctx = this.audioCtx;
      if (!ctx) return;

      const now = ctx.currentTime;
      const master = ctx.createGain();
      master.gain.setValueAtTime(0.0001, now);
      master.gain.exponentialRampToValueAtTime(0.65, now + 1.0);
      master.connect(this.audioOut);

      // Генерируем стерео-импульс концертного зала (2.6 с) для объёмного «кинотеатрального» звучания
      const sampleRate = ctx.sampleRate;
      const revLen = Math.floor(sampleRate * 2.6);
      const revBuf = ctx.createBuffer(2, revLen, sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = revBuf.getChannelData(ch);
        for (let i = 0; i < revLen; i++) {
          const decay = Math.pow(1 - i / revLen, 2.6);
          d[i] = (Math.random() * 2 - 1) * decay;
        }
      }
      const reverb = ctx.createConvolver();
      reverb.buffer = revBuf;
      const revWet = ctx.createGain();
      revWet.gain.setValueAtTime(0.55, now);
      reverb.connect(revWet);
      revWet.connect(master);

      const dryBus = ctx.createGain();
      dryBus.gain.setValueAtTime(0.65, now);
      dryBus.connect(master);

      // Тёплый оркестровый фильтр струнного ансамбля
      const stringFilter = ctx.createBiquadFilter();
      stringFilter.type = 'lowpass';
      stringFilter.frequency.setValueAtTime(780, now);
      stringFilter.Q.setValueAtTime(0.8, now);
      stringFilter.connect(dryBus);
      stringFilter.connect(reverb);

      // Плавное кинематографичное нарастание/дыхание струнных
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(0.11, now);
      lfoGain.gain.setValueAtTime(360, now);
      lfo.connect(lfoGain);
      lfoGain.connect(stringFilter.frequency);
      lfo.start(now);

      // Эпическая прогрессия аккордов: Dm → Bb → F → C (классика кинотрейлеров)
      const progression = [
        { bass: 73.42, pad: [146.83, 220.0, 293.66, 349.23], arp: [293.66, 440.0, 349.23, 440.0, 587.33, 440.0, 349.23, 440.0] }, // Dm
        { bass: 58.27, pad: [116.54, 174.61, 233.08, 293.66], arp: [233.08, 349.23, 293.66, 349.23, 466.16, 349.23, 293.66, 349.23] }, // Bb
        { bass: 87.31, pad: [130.81, 174.61, 261.63, 349.23], arp: [261.63, 349.23, 329.63, 349.23, 523.25, 349.23, 329.63, 349.23] }, // F
        { bass: 65.41, pad: [130.81, 196.0, 261.63, 329.63], arp: [261.63, 392.0, 329.63, 392.0, 523.25, 392.0, 329.63, 392.0] }     // C
      ];

      // Глубокий оркестровый бас-контрабас + виолончель
      const bassOsc1 = ctx.createOscillator();
      const bassOsc2 = ctx.createOscillator();
      const bassGain = ctx.createGain();
      bassOsc1.type = 'triangle';
      bassOsc2.type = 'sawtooth';
      bassOsc1.frequency.setValueAtTime(progression[0].bass, now);
      bassOsc2.frequency.setValueAtTime(progression[0].bass * 2, now);
      bassOsc2.detune.setValueAtTime(-5, now);
      bassGain.gain.setValueAtTime(0.28, now);
      bassOsc1.connect(bassGain);
      bassOsc2.connect(bassGain);
      bassGain.connect(stringFilter);
      bassOsc1.start(now);
      bassOsc2.start(now);

      // Богатый хор струнных (8 расстроенных голосов для плотного оркестрового объёма)
      const padOscs = [];
      const padGain = ctx.createGain();
      padGain.gain.setValueAtTime(0.11, now);
      padGain.connect(stringFilter);
      progression[0].pad.forEach((freq) => {
        [-9, 9].forEach((det) => {
          const osc = ctx.createOscillator();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(freq, now);
          osc.detune.setValueAtTime(det, now);
          osc.connect(padGain);
          osc.start(now);
          padOscs.push(osc);
        });
      });

      // Секвенсор: мягкое фортепианное арпеджио + редкие глубокие удары таико (16 шагов = 1 такт)
      let step = 0;
      let chordIdx = 0;
      const stepMs = 265; // ~113 BPM
      const seqTimer = setInterval(() => {
        if (!this._trailerMusic || !this.audioCtx || !this.soundEnabled) return;
        if (this.audioCtx.state !== 'running') return; // вкладка свёрнута: ноты не копятся, чтобы не грянуть разом
        const t = this.audioCtx.currentTime;
        const barStep = step % 16;

        // Смена аккорда каждые 16 шагов (~4.2 с)
        if (barStep === 0 && step > 0) {
          chordIdx = (chordIdx + 1) % progression.length;
          const p = progression[chordIdx];
          bassOsc1.frequency.setTargetAtTime(p.bass, t, 0.35);
          bassOsc2.frequency.setTargetAtTime(p.bass * 2, t, 0.35);
          padOscs.forEach((osc, i) => {
            osc.frequency.setTargetAtTime(p.pad[Math.floor(i / 2)], t, 0.45);
          });
        }

        const p = progression[chordIdx];

        // Фортепианная нота арпеджио с быстрой атакой, тёплым тембром и залом-реверберацией
        const noteFreq = p.arp[step % p.arp.length];
        const piano1 = this.audioCtx.createOscillator();
        const piano2 = this.audioCtx.createOscillator();
        const pFilter = this.audioCtx.createBiquadFilter();
        const pGain = this.audioCtx.createGain();
        piano1.type = 'triangle';
        piano2.type = 'sine';
        piano1.frequency.setValueAtTime(noteFreq, t);
        piano2.frequency.setValueAtTime(noteFreq * 2, t);
        pFilter.type = 'lowpass';
        pFilter.frequency.setValueAtTime(2200, t);
        pFilter.frequency.exponentialRampToValueAtTime(520, t + 0.65);
        const accent = barStep === 0 || barStep === 8 ? 0.24 : 0.15;
        pGain.gain.setValueAtTime(0.0001, t);
        pGain.gain.linearRampToValueAtTime(accent, t + 0.012);
        pGain.gain.exponentialRampToValueAtTime(0.0008, t + 0.85);
        piano1.connect(pFilter);
        piano2.connect(pFilter);
        pFilter.connect(pGain);
        pGain.connect(dryBus);
        pGain.connect(reverb);
        piano1.start(t);
        piano2.start(t);
        piano1.stop(t + 0.9);
        piano2.stop(t + 0.9);

        // Эпические удары таико (на 1-ю, 7-ю и 11-ю доли — настоящий кинематографичный ритм!)
        if (barStep === 0 || barStep === 6 || barStep === 10 || barStep === 14) {
          const heavy = barStep === 0;
          const drum = this.audioCtx.createOscillator();
          const dGain = this.audioCtx.createGain();
          drum.type = 'sine';
          drum.frequency.setValueAtTime(heavy ? 98 : 82, t);
          drum.frequency.exponentialRampToValueAtTime(34, t + (heavy ? 0.42 : 0.26));
          dGain.gain.setValueAtTime(0.001, t);
          dGain.gain.linearRampToValueAtTime(heavy ? 0.62 : 0.34, t + 0.015);
          dGain.gain.exponentialRampToValueAtTime(0.0008, t + (heavy ? 0.65 : 0.38));
          drum.connect(dGain);
          dGain.connect(dryBus);
          dGain.connect(reverb);
          drum.start(t);
          drum.stop(t + 0.7);
        }

        step += 1;
      }, stepMs);

      this._trailerMusic = {
        master,
        oscs: [lfo, bassOsc1, bassOsc2, ...padOscs],
        timers: [seqTimer]
      };
    }

    _stopTrailerMusic() {
      const m = this._trailerMusic;
      if (!m) return;
      this._trailerMusic = null;
      m.timers.forEach((id) => clearInterval(id));
      if (this.audioCtx) {
        const t = this.audioCtx.currentTime;
        try {
          m.master.gain.cancelScheduledValues(t);
          m.master.gain.setTargetAtTime(0.0001, t, 0.16);
        } catch (e) {}
      }
      setTimeout(() => {
        m.oscs.forEach((o) => {
          try {
            o.stop();
            o.disconnect();
          } catch (e) {}
        });
        try {
          m.master.disconnect();
        } catch (e) {}
      }, 650);
    }

    // Автоматический событийный 5-главный кинематографичный 3D-трейлер (без рассинхрона таймеров!):
    // БПЛА → РСЗО «Град» → Крылатая «Сумар» → «Гадр» → «Шахаб-3» (каждая глава: цель → пуск ПВО → слежение за перехватчиком → замедленный перехват!)
    startTrailer(onChapter, onEnd, onFade, onPreload) {
      if (this.powerRunning) this.stopPower('trailer');
      if (this.power4 && this.power4.active) this.clearSimulation(); // иначе трейлер запомнит настройки Power 4 как пользовательские
      this.stopTrailer(false);
      // Гарантируем, что в Трейлере стоят все 4 батареи ПВО и все 5 пусковых установок угроз!
      const missingLaunchers =
        !this.mlrsLaunchers.length ||
        !this.padLaunchers.drone.length ||
        !this.padLaunchers.cruise.length ||
        !this.shahabLaunchers.ballisticMid.length ||
        !this.shahabLaunchers.ballisticSpace.length;
      if (this.systems.length === 0 || missingLaunchers) {
        this.loadDefaultTemplate();
      }
      this.trailerRunning = true;
      this._trailerOnChapter = onChapter;
      this._trailerOnEnd = onEnd;
      this._trailerOnFade = onFade || null;
      this._trailerOnPreload = onPreload || null;
      this._smoothFollowTimer = 0;
      this._trailerSavedState = {
        timeScale: this.timeScale,
        cinematicIntercept: this.cinematicIntercept,
        autoFly: this.autoFlyToLauncher,
        showDots: this.showDots,
        showTrails: this.showTrails
      };

      this._trailerChapters = [
        { key: 'drone', title: 'I · SHAHED-136 UAV VS IRON DOME', hasLauncher: true, chaseScale: 18 },
        { key: 'rocket', title: 'II · BM-21 GRAD MLRS VS IRON DOME', hasLauncher: true, chaseScale: 24 },
        { key: 'cruise', title: 'III · SOUMAR CRUISE MISSILE VS DAVID\'S SLING', hasLauncher: true, chaseScale: 25 },
        { key: 'ballisticMid', title: 'IV · GHADR BALLISTIC MISSILE VS ARROW-2', hasLauncher: true, chaseScale: 32 },
        { key: 'ballisticSpace', title: 'V · SPACE · SHAHAB-3 VS ARROW-3 KILL VEHICLE', hasLauncher: true, chaseScale: 42 },
        { key: 'finale', title: 'VI · FINALE · MASS GHADR & SHAHAB-3 INTERCEPT (SAUDI ARABIA VIEW)', isFinale: true }
      ];
      this._trailerIdx = -1;
      this._trailerPhase = 'preloading';
      this._trailerTimer = 0;
      this._trailerThreat = null;
      this._trailerIc = null;
      this.trailerSpeedMult = 1;
      this.stageSlowMoTimer = 0;

      this.cinematicIntercept = true;
      this.autoFlyToLauncher = true;
      if (this.trailsGroup) this.trailsGroup.visible = !!this.showTrails;

      // Сначала полностью прогреваем ВСЕ тайлы сцен Трейлера в GPU-кэш, чтобы карта открывалась 100% моментально с первого кадра!
      if (this._trailerOnPreload) this._trailerOnPreload(true, 0);
      this._preloadTrailerAssetsSync(
        (pct) => {
          if (this.trailerRunning && this._trailerOnPreload) {
            this._trailerOnPreload(true, pct);
          }
        },
        () => {
          if (!this.trailerRunning || this._trailerPhase !== 'preloading') return;
          if (this._trailerOnPreload) this._trailerOnPreload(false, 100);
          this._startTrailerMusic();
          this._advanceTrailerChapter();
        }
      );
    }

    setTrailerSpeed(mult) {
      this.trailerSpeedMult = Math.max(1, Math.min(8, Number(mult) || 1));
    }

    jumpTrailerChapter(index) {
      if (!this.trailerRunning || !this._trailerChapters) return;
      const wasPreloading = this._trailerPhase === 'preloading';
      const clamped = Math.max(0, Math.min(this._trailerChapters.length - 1, index));
      this.trailerTimers.forEach((id) => clearTimeout(id));
      this.trailerTimers = [];
      this.slowMoHoldTimer = 0;
      this.stageSlowMoTimer = 0;
      this.savedCamBeforeSlowMo = null;
      this.slowMoFocusPos = null;
      if (wasPreloading) {
        if (this._trailerOnPreload) this._trailerOnPreload(false, 100);
        this._startTrailerMusic();
      }
      this._trailerIdx = clamped - 1;
      this._advanceTrailerChapter();
    }

    stepTrailerChapter(delta) {
      if (!this.trailerRunning || !this._trailerChapters) return;
      const nextIdx = this._trailerIdx + delta;
      if (nextIdx >= this._trailerChapters.length) {
        this.stopTrailer(true);
        return;
      }
      this.jumpTrailerChapter(Math.max(0, nextIdx));
    }

    _advanceTrailerChapter() {
      this.trailerTimers.forEach((id) => clearTimeout(id));
      this.trailerTimers = [];
      this.stageSlowMoTimer = 0;
      this._trailerIdx += 1;
      if (this._trailerIdx >= this._trailerChapters.length) {
        if (this._trailerOnChapter) this._trailerOnChapter('ISRAEL AIR & MISSILE DEFENSE · 3D SIMULATOR', -1, this._trailerChapters.length);
        this.unfollowThreat();
        this.setCameraPreset('iso');
        this.setTimeScale(1);
        this._trailerPhase = 'outro';
        this._trailerTimer = 0;
        return;
      }

      const ch = this._trailerChapters[this._trailerIdx];
      if (this._trailerOnChapter) this._trailerOnChapter(ch.title, this._trailerIdx, this._trailerChapters.length);
      this.clearSimulation();
      this._trailerThreat = null;
      this._trailerIc = null;
      this.savedCamBeforeSlowMo = null;
      this.slowMoFocusPos = null;
      this.slowMoHoldTimer = 0;
      this._smoothFollowTimer = 0;

      if (ch.isFinale) {
        // Гранд-финал: взгляд со стороны Саудовской Аравии вверх в космос (+14° над горизонтом — внизу видна полоса земли и карты, а 80% кадра занимает звёздное небо!)
        this.cinematicIntercept = false;
        this.unfollowThreat();
        const allowTrails = !!(this._trailerSavedState && this._trailerSavedState.showTrails);
        this.setShowTrails(allowTrails);
        this.showDots = true;
        const skyLook = window.latLonToXZ(32.1, 37.6);
        const finaleCam = {
          targetX: skyLook.x,
          targetY: 48,
          targetZ: skyLook.z,
          distance: 185,
          pitch: -0.25,
          yaw: 0.16
        };
        this.targetCam = { ...finaleCam };
        this.camState = { ...finaleCam };
        this._updateDynamicTiles(finaleCam.distance);
        this.setTimeScale(36);
        this._trailerPhase = 'finale';
        this._trailerTimer = 0;
        if (this._trailerOnFade) this._trailerOnFade(false);

        // Запускаем 44 ракеты «Гадр» и «Шахаб-3» плотными волнами для масштабного космического перехвата!
        for (let i = 0; i < 44; i++) {
          const key = i % 2 === 0 ? 'ballisticSpace' : 'ballisticMid';
          const id = setTimeout(() => {
            if (this.trailerRunning && this._trailerPhase === 'finale') {
              this.launchThreat(key, 2.2, false);
            }
          }, Math.round((i * 220) / Math.max(1, this.trailerSpeedMult)));
          this.trailerTimers.push(id);
        }
        return;
      }

      this.cinematicIntercept = true;
      const allowTrails = !!(this._trailerSavedState && this._trailerSavedState.showTrails);
      this.setShowTrails(allowTrails);
      this.showDots = true;
      this.setTimeScale(1);
      if (this._trailerOnFade) this._trailerOnFade(false);

      const preLauncher =
        ch.key === 'rocket'
          ? (this.mlrsLaunchers && this.mlrsLaunchers[0]) || null
          : ch.key === 'drone' || ch.key === 'cruise'
            ? (this.padLaunchers && this.padLaunchers[ch.key] && this.padLaunchers[ch.key][0]) || null
            : (this.shahabLaunchers && this.shahabLaunchers[ch.key] && this.shahabLaunchers[ch.key][0]) || null;

      if (ch.hasLauncher && preLauncher) {
        // Без чёрных шторок и пауз: сразу открываем чистый кадр на 3D-пусковой установке!
        this._trailerLauncher = preLauncher;
        this._focusOnLauncher(preLauncher, true);
        this._trailerPhase = 'preLaunch';
        this._trailerTimer = 0;
        return;
      }

      this._trailerLauncher = null;
      this.launchThreat(ch.key, 0, ch.hasLauncher);
      this._trailerThreat = this.threats[this.threats.length - 1] || null;
      this._trailerPhase = 'showTarget';
      this._trailerTimer = 0;
      if (this._trailerOnFade) this._trailerOnFade(false);
      if (!ch.hasLauncher && this._trailerThreat) {
        this.followThreat(this._trailerThreat.id);
      }
    }

    _updateTrailer(dt) {
      if (!this.trailerRunning || this._trailerPhase === 'preloading') return;
      const spd = this.stageSlowMoTimer > 0 ? 1 : this.trailerSpeedMult;
      this._trailerTimer += dt * spd;
      const ch = this._trailerChapters[this._trailerIdx];

      if (this._trailerPhase === 'outro') {
        if (this._trailerTimer >= 1.8) {
          this.stopTrailer(true);
        }
        return;
      }

      if (this._trailerPhase === 'finale') {
        this.showDots = true;
        this.targetCam.yaw += dt * 0.008;
        if (this._trailerTimer >= 24.0 || (this._trailerTimer >= 16.0 && this.threats.length === 0)) {
          this._advanceTrailerChapter();
        }
        return;
      }

      // Фаза 0: 1.5 с статичный кинематографичный кадр 3D-пусковой (камера НЕ двигается!), затем сразу пуск!
      if (this._trailerPhase === 'preLaunch') {
        if (this._trailerTimer >= 1.5) {
          this.launchThreat(ch.key, 0, false, null, this._trailerLauncher || null);
          this._trailerThreat = this.threats[this.threats.length - 1] || null;
          this._trailerPhase = 'showTarget';
          this._trailerTimer = 0;
        }
        return;
      }

      const th = this._trailerThreat;
      // Фаза 1: камера 100% СТАТИЧНА (как штатив в кино!) — БПЛА/ракета красиво срывается с ПУ и уходит вверх-вдаль через кадр,
      // затем сразу переходим в постоянное крутящееся слежение за целью!
      if (this._trailerPhase === 'showTarget') {
        const isHeavyBallistic = ch.key === 'ballisticMid' || ch.key === 'ballisticSpace';
        const showDur = isHeavyBallistic ? 2.2 : 1.65;
        if (this._trailerTimer >= showDur) {
          if (th && th.alive) {
            this.followThreat(th.id, false);
          }
          this._trailerPhase = 'waitIntercept';
          this._trailerTimer = 0;
        }
        return;
      }

      // Фаза 2: постоянное крутящееся слежение за целью до пуска ПВО (для Гадр и Шахаб-3 — полноценный разгон и отделение БЧ в кадре ДО пуска ПВО!)
      if (this._trailerPhase === 'waitIntercept') {
        if (th && th.alive && this.focusedThreatId !== th.id) {
          this.followThreat(th.id, false);
        }
        const isHeavyBallistic = ch.key === 'ballisticMid' || ch.key === 'ballisticSpace';
        if (this.stageSlowMoTimer <= 0) {
          if (this._trailerTimer < (isHeavyBallistic ? 1.2 : 0.75)) {
            this.setTimeScale(1);
          } else {
            // Пока БР разгоняется до отделения БЧ, идём плавно (14×), чтобы зрелищно увидеть разгон и момент отделения двигателя!
            const targetChase = isHeavyBallistic && th && !th.stageSeparated ? 14 : ch.chaseScale;
            const ramp = Math.min(1, (this._trailerTimer - (isHeavyBallistic ? 1.2 : 0.75)) / 1.1);
            this.setTimeScale(1 + (targetChase - 1) * (ramp * ramp * (3 - 2 * ramp)));
          }
        }
        if (!this.dragMode) {
          this.targetCam.yaw += dt * (this.stageSlowMoTimer > 0 ? 0.34 : 0.28);
          this.targetCam.pitch = 0.14;
        }
        const activeIc = this.interceptors.find((i) => i.alive && !(i.coast > 0) && i.threat === th);
        const sepReady = !isHeavyBallistic || !th || (th.stageSeparated && this.stageSlowMoTimer <= 0);
        if (activeIc && sepReady) {
          this._trailerIc = activeIc;
          this._trailerPhase = 'showBattery';
          this._trailerTimer = 0;
          this.unfollowThreat();
          const lp = (activeIc.system && activeIc.system.launcherPos) || new THREE.Vector3(0, 0.02, 0);
          const lpGroundY = this.getTerrainY(lp.x, lp.z);
          // Кадр смотрит ЧАСТИЧНО ВВЕРХ (pitch = -0.10): внизу 3D-установка ПВО, верхние 2/3 — небо и замедленный (0.42×) старт перехватчика!
          const icDir = activeIc.velDir || activeIc.launchDir || new THREE.Vector3(0, 1, 0);
          const icYaw = Math.hypot(icDir.x, icDir.z) > 0.05 ? Math.atan2(icDir.x, icDir.z) : 0.1;
          const heroCam = {
            targetX: lp.x,
            targetY: lpGroundY + 0.0085,
            targetZ: lp.z,
            distance: 0.0165,
            pitch: -0.10,
            yaw: icYaw + 0.62
          };
          this.targetCam = { ...heroCam };
          this.camState = { ...heroCam };
          this._updateDynamicTiles(heroCam.distance);
          this.setTimeScale(0.42);
          const sid = activeIc.system ? activeIc.system.typeId || activeIc.system.id : '';
          if (sid === 'iron-dome') {
            this._playTamirLaunchSound(lp, true);
          } else if (sid === 'davids-sling') {
            this._playMlrsLaunchSound(lp, true);
          } else {
            this._playBallisticIgnitionSound(lp, true);
          }
        } else if (!th || !th.alive) {
          this._trailerPhase = 'postHit';
          this._trailerTimer = 0;
        }
        return;
      }

      // Фаза 3: 1.85 с статичный слегка замедленный (0.42×) пуск ПВО снизу вверх (камера НЕ двигается!) → сразу крутящееся слежение за перехватчиком!
      if (this._trailerPhase === 'showBattery') {
        if (this._trailerTimer >= 1.85) {
          this.setTimeScale(1);
          if (this._trailerIc && this._trailerIc.alive) {
            this.followThreat(this._trailerIc.id, false);
          }
          this._trailerPhase = 'trackIc';
          this._trailerTimer = 0;
        }
        return;
      }

      // Фаза 4: постоянное красивое крутящееся слежение за перехватчиком (перехватчик ВСЕГДА в центре экрана!) прямо до замедленного перехвата
      if (this._trailerPhase === 'trackIc') {
        if (this._trailerIc && this._trailerIc.alive && !this.slowMoFocusPos && this.focusedThreatId !== this._trailerIc.id) {
          this.followThreat(this._trailerIc.id, false);
        }
        if (this.stageSlowMoTimer <= 0) {
          if (this._trailerTimer < 0.55) {
            this.setTimeScale(1);
          } else {
            const ramp = Math.min(1, (this._trailerTimer - 0.55) / 0.85);
            this.setTimeScale(1 + (ch.chaseScale - 1) * (ramp * ramp * (3 - 2 * ramp)));
          }
        }
        if (!this.dragMode && !this.slowMoFocusPos) {
          this.targetCam.yaw += dt * (this.stageSlowMoTimer > 0 ? 0.36 : 0.30);
          this.targetCam.pitch = 0.14;
        }
        if (!th || !th.alive) {
          this._trailerPhase = 'postHit';
          this._trailerTimer = 0;
        }
        return;
      }

      // Фаза 5: завершение замедленного взрыва и чистый переход к следующей главе без затуханий и пауз!
      if (this._trailerPhase === 'postHit') {
        if (!this.dragMode) {
          this.targetCam.yaw += dt * 0.12;
        }
        if (this.slowMoHoldTimer <= 0 && this._trailerTimer >= 0.75) {
          this._advanceTrailerChapter();
        }
      }
    }

    stopTrailer(notify = true) {
      this._stopTrailerMusic();
      this.trailerTimers.forEach((id) => clearTimeout(id));
      this.trailerTimers = [];
      const wasRunning = this.trailerRunning;
      this.trailerRunning = false;
      this.trailerSpeedMult = 1;
      this.stageSlowMoTimer = 0;
      this._trailerPhase = null;
      this._trailerLauncher = null;
      this._trailerThreat = null;
      this._trailerIc = null;
      this._smoothFollowTimer = 0;
      if (this._trailerOnFade) this._trailerOnFade(false);
      if (this._trailerOnPreload) this._trailerOnPreload(false, 0);
      if (wasRunning && this._trailerSavedState) {
        this.setTimeScale(this._trailerSavedState.timeScale);
        this.cinematicIntercept = this._trailerSavedState.cinematicIntercept;
        this.autoFlyToLauncher = this._trailerSavedState.autoFly;
        this.showDots = this._trailerSavedState.showDots;
        this.setShowTrails(this._trailerSavedState.showTrails);
        this._trailerSavedState = null;
      }
      if (notify && wasRunning && this._trailerOnEnd) {
        this._trailerOnEnd();
      }
    }

    // Инициализация реалистичного процедурного Web Audio движка для рёва ЖРД «Гадр» и «Шахаб-3»
    // «suspended» (автозапуск запрещён) и «interrupted» (телефон, свёрнутая вкладка) — будим по действию пользователя
    _wakeAudio() {
      const c = this.audioCtx;
      if (c && this.soundEnabled && !document.hidden && c.state !== 'running' && c.state !== 'closed') c.resume().catch(() => {});
    }

    // Общий выход всех звуков. До уровня 0,85 сигнал проходит без изменений, выше мягко скругляется и не
    // доходит до 1, поэтому несколько громких событий сразу не дают хрипа
    _makeAudioOut(ctx) {
      const range = 4, knee = 0.85, n = 8193;
      const curve = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const x = ((i * 2) / (n - 1) - 1) * range;
        const a = Math.abs(x);
        curve[i] = a <= knee ? x : Math.sign(x) * (knee + (0.99 - knee) * Math.tanh((a - knee) / (0.99 - knee)));
      }
      const out = ctx.createGain();
      const pre = ctx.createGain();
      pre.gain.value = 1 / range;
      const limit = ctx.createWaveShaper();
      limit.curve = curve;
      const mix = ctx.createGain(); // сюда играет атмосфера: в обход точки, по которой она себя приглушает
      // мягкий лимитер: десятки близких ракет и взрывов складываются без хрипа
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -4; comp.knee.value = 6; comp.ratio.value = 12;
      comp.attack.value = 0.003; comp.release.value = 0.2;
      const trim = ctx.createGain();
      trim.gain.value = 0.88; // снимает добавку громкости, которую компрессор браузера вносит сам
      out.connect(mix).connect(comp).connect(trim).connect(pre).connect(limit).connect(ctx.destination);
      out.mix = mix;
      return out;
    }

    // Живая громкость: пока звук взрыва играет, он тише с удалением камеры и громче с приближением. Возвращает вход,
    // к которому подключается голос вместо dest. 'abs' — удар о землю: сначала свой компрессор (иначе громкая запись
    // упирается в общий лимитер и удаления не слышно), потом громкость по расстоянию. 'rel' — относительно точки старта
    _followSound(dest, pos, mode, curve, outK) {
      const ctx = this.audioCtx;
      if (!ctx || !dest || !pos || this.trailerRunning) return dest;
      const input = mode === 'abs' ? ctx.createDynamicsCompressor() : curve ? ctx.createWaveShaper() : ctx.createGain();
      const gain = ctx.createGain(), lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.Q.value = 0.5;
      let tail = input;
      if (mode === 'abs') { input.threshold.value = -4; input.knee.value = 6; input.ratio.value = 12; input.attack.value = 0.003; input.release.value = 0.2; }
      else if (curve) { input.curve = curve; const k = ctx.createGain(); k.gain.value = outK; input.connect(k); tail = k; }
      tail.connect(gain); gain.connect(lp); lp.connect(dest);
      const v = { input, tail, gain, lp, x: pos.x, y: pos.y, z: pos.z, abs: mode === 'abs', d0: 0, until: ctx.currentTime + (mode === 'abs' ? 30 : 12) };
      v.d0 = this._soundKm(v);
      this._followGain(v, 0);
      this._soundFollow.push(v);
      return input;
    }

    _soundKm(v) {
      const c = this.camera.position;
      return Math.hypot(v.x - c.x, v.y - c.y, v.z - c.z) / window.KM_TO_UNITS;
    }

    _followGain(v, ease) {
      const d = this._soundKm(v), law = (km) => Math.min(1, 1.1 / (0.5 + km)); // до 0,6 км — полная, 3 км — −10 дБ, 10 км — −20 дБ
      const cut = (km) => 1 / (1 + Math.pow(km / 3, 1.3));
      const g = v.abs ? law(d) : Math.min(1.8, law(d) / law(v.d0));
      const hz = Math.max(300, 19000 * Math.min(1, v.abs ? cut(Math.max(0, d - 0.6)) : cut(d) / cut(v.d0)));
      const now = this.audioCtx.currentTime;
      if (ease) { v.gain.gain.setTargetAtTime(g, now, ease); v.lp.frequency.setTargetAtTime(hz, now, ease); }
      else { v.gain.gain.value = g; v.lp.frequency.value = hz; }
    }

    _followSounds() {
      const L = this._soundFollow;
      if (!L.length || !this.audioCtx) return;
      let n = 0;
      for (let i = 0; i < L.length; i++) {
        const v = L[i];
        if (this.audioCtx.currentTime > v.until) { v.input.disconnect(); v.tail.disconnect(); v.lp.disconnect(); continue; }
        this._followGain(v, 0.08);
        L[n++] = v;
      }
      L.length = n;
    }

    // Прежний вызов проигрывает звук в живой узел вместо общего выхода
    _playFollowed(play, obj, key, pos, mode, curve, outK) {
      if (!this.audioCtx) return play();
      const dest = obj[key];
      obj[key] = this._followSound(dest, pos, mode, curve, outK);
      try { return play(); } finally { obj[key] = dest; }
    }

    // перехват: то же самое, относительно громкости в миг прихода хлопка
    _followIntercept() {
      const air = this.interceptAudio;
      if (air && !air._followed) { 
        air._followed = true;
        const arrive = air._arrive.bind(air);
        air._arrive = (e, ...rest) => {
          const comp = air.comp, sampleIn = air.sampleIn;
          if (air.ctx !== this.audioCtx || e.cls === 'arrow-3') return arrive(e, ...rest);
          air.comp = this._followSound(comp, e, 'rel');
          if (sampleIn) air.sampleIn = this._followSound(air.bus, e, 'rel', sampleIn.curve, window.INTERCEPT_AUDIO_CONFIG.sampleOut);
          try { return arrive(e, ...rest); } finally { air.comp = comp; air.sampleIn = sampleIn; }
        };
      }
    }

    _ensureRocketAudio() {
      if (!this.soundEnabled) return null;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!this.audioCtx) {
        this.audioCtx = new AudioCtx();
        this.audioOut = this._makeAudioOut(this.audioCtx);
        if (this.groundImpact) this.groundImpact.prepare(this.audioCtx); // звук удара запекается заранее
        if (this.uavImpactAudio) this.uavImpactAudio.attach(this.audioCtx, this.audioOut);
        if (this.cruiseImpactAudio) this.cruiseImpactAudio.attach(this.audioCtx, this.audioOut);
        if (this.ballisticImpactAudio) this.ballisticImpactAudio.attach(this.audioCtx, this.audioOut);
        if (this.stageImpactAudio) this.stageImpactAudio.attach(this.audioCtx, this.audioOut);
      }
      this._wakeAudio();
      if (this.rocketAudio) return this.rocketAudio;

      const ctx = this.audioCtx;
      // Генерируем 3-секундный буфер плотного розового/коричневого шума для глубокого ракетного рёва и треска сопла
      const sampleRate = ctx.sampleRate;
      const length = sampleRate * 3;
      const noiseBuf = ctx.createBuffer(1, length, sampleRate);
      const data = noiseBuf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        // Лёгкий характерный «треск» сверхзвуковой струи ракетного двигателя
        const crackle = Math.random() < 0.008 ? (Math.random() * 2 - 1) * 1.4 : 0;
        data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11 + crackle * 0.28));
        b6 = white * 0.115926;
      }

      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      src.loop = true;

      // Слой 1: глубокий низкочастотный грохот запуска и сопла (50–150 Гц)
      const rumbleFilter = ctx.createBiquadFilter();
      rumbleFilter.type = 'lowpass';
      rumbleFilter.frequency.value = 145;
      rumbleFilter.Q.value = 1.1;
      const rumbleGain = ctx.createGain();
      rumbleGain.gain.value = 1.35;

      // Слой 2: мощный реактивный рёв и треск пламени (280–850 Гц)
      const roarFilter = ctx.createBiquadFilter();
      roarFilter.type = 'bandpass';
      roarFilter.frequency.value = 460;
      roarFilter.Q.value = 0.65;
      const roarGain = ctx.createGain();
      roarGain.gain.value = 0.72;

      // Слой 3: рёв боеголовки, горящей в атмосфере (отдельный модуль reentry-sound.js)
      this.reentryAudio = new window.ReentrySound(ctx, this.audioOut);
      this.stageFallAudio = window.StageFallAudio ? new window.StageFallAudio(ctx, this.audioOut) : null; // гул и свист падающей ступени
      this.plumeAudio = new window.PlumeAudio(ctx, this.audioOut); // рёв двигателей с запаздыванием и Доплером
      this.interceptAudio = new window.InterceptAudio(ctx, this.audioOut);
        this._followIntercept();
      this.interceptAudio.onStatus = (s) => this.onInterceptSoundStatus && this.onInterceptSoundStatus(s);
      if (window.AmbientAudio) this.ambient = new window.AmbientAudio(ctx, this.audioOut.mix || this.audioOut, this.audioOut); // ветер и высота

      const masterGain = ctx.createGain();
      masterGain.gain.value = 0;

      src.connect(rumbleFilter);
      rumbleFilter.connect(rumbleGain);
      rumbleGain.connect(masterGain);

      src.connect(roarFilter);
      roarFilter.connect(roarGain);
      roarGain.connect(masterGain);

      masterGain.connect(this.audioOut);
      src.start();

      this.rocketAudio = { src, rumbleFilter, rumbleGain, roarFilter, roarGain, masterGain };

      // Мотор БПЛА «Шахед-136»: четырёхцилиндровый двухтактный с толкающим винтом — uav-engine-audio.js
      this.uavAudio = new window.UavEngineSound(ctx, this.audioOut);
      return this.rocketAudio;
    }

    // Резкий, шипящий твердотопливный старт снаряда РСЗО БМ-21 «Град» / «Станнер» из трубы
    _playMlrsLaunchSound(originPos, forceFull = false) {
      if (!this.soundEnabled || this.timeScale === 0) return;
      const d = this.camera.position.distanceTo(originPos);
      const maxHearDist = 3.5;
      if (!forceFull && d >= maxHearDist) return;

      this._ensureRocketAudio();
      if (!this.audioCtx) return;
      if (this.plumeAudio && !this.trailerRunning) return; // пуск слышен через plume-audio.js, когда звук долетит
      const ctx = this.audioCtx;
      const now = ctx.currentTime;
      const trailerSfxMult = this.trailerRunning ? 0.38 : 1.0;
      const soft = this.powerRunning ? 0.7 : 1;
      const vol = (forceFull ? 1.0 : Math.pow(Math.max(0, 1 - d / maxHearDist), 1.4)) * trailerSfxMult * soft;

      const dur = 1.65;
      const sr = ctx.sampleRate;
      const buf = ctx.createBuffer(1, Math.floor(sr * dur), sr);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < ch.length; i++) {
        const w = Math.random() * 2 - 1;
        const crack = Math.random() < (this.powerRunning ? 0.008 : 0.03) ? (Math.random() * 2 - 1) * 1.7 : 0;
        ch[i] = Math.max(-1, Math.min(1, w * 0.65 + crack * 0.5));
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1450, now);
      bp.frequency.exponentialRampToValueAtTime(480, now + dur);
      bp.Q.value = 0.6;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.95 * vol, now + 0.04);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);

      src.connect(bp);
      bp.connect(g);
      g.connect(this.audioOut);
      src.start(now);
      src.stop(now + dur + 0.05);
    }

    // Мощный, громкий и «шороховатый» грохот зажигания и отрыва ракет «Гадр» / «Шахаб-3» / «Хец-2/3»
    _playBallisticIgnitionSound(originPos, forceFull = false) {
      if (!this.soundEnabled || this.timeScale === 0) return;
      const d = this.camera.position.distanceTo(originPos);
      const maxHearDist = 4.0;
      if (!forceFull && d >= maxHearDist) return;

      this._ensureRocketAudio();
      if (!this.audioCtx) return;
      if (this.plumeAudio && !this.trailerRunning) return; // пуск слышен через plume-audio.js, когда звук долетит

      const ctx = this.audioCtx;
      const now = ctx.currentTime;
      const prox = forceFull ? 1.0 : Math.max(0, 1 - d / maxHearDist);
      const trailerSfxMult = this.trailerRunning ? 0.38 : 1.0;
      const vol = Math.pow(prox, 1.4) * trailerSfxMult * (this.powerRunning ? 0.65 : 1);

      // 1. Ударная волна воспламенения двигателя (глубокий суббасовый удар 100 -> 26 Гц)
      const thumpOsc = ctx.createOscillator();
      const thumpGain = ctx.createGain();
      thumpOsc.type = 'triangle';
      thumpOsc.frequency.setValueAtTime(105, now);
      thumpOsc.frequency.exponentialRampToValueAtTime(26, now + 0.42);
      thumpGain.gain.setValueAtTime(0.001, now);
      thumpGain.gain.linearRampToValueAtTime(0.95 * vol, now + 0.025);
      thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
      thumpOsc.connect(thumpGain);
      thumpGain.connect(this.audioOut);
      thumpOsc.start(now);
      thumpOsc.stop(now + 0.7);

      // 2. Плотный «шороховатый» сверхзвуковой треск и рёв струи по газоотбойнику (4.2 сек)
      const dur = 4.2;
      const sr = ctx.sampleRate;
      const buf = ctx.createBuffer(1, Math.floor(sr * dur), sr);
      const ch = buf.getChannelData(0);
      let brown = 0;
      for (let i = 0; i < ch.length; i++) {
        const w = Math.random() * 2 - 1;
        brown = (brown + 0.09 * w) / 1.09;
        // Агрессивный треск ударных волн (характерный «рвущийся» ракетный шорох!)
        const grit = Math.random() < (this.powerRunning ? 0.01 : 0.045) ? (Math.random() * 2 - 1) * 1.9 : 0;
        ch[i] = Math.max(-1, Math.min(1, brown * 1.9 + w * 0.48 + grit * 0.65));
      }

      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = buf;

      // Мягко-жёсткий сатуратор для мощного «шершавого» перегруженного рокота
      const shaper = ctx.createWaveShaper();
      const curve = new Float32Array(256);
      for (let i = 0; i < 256; i++) {
        const x = (i * 2) / 256 - 1;
        curve[i] = Math.tanh(x * 3.2);
      }
      shaper.curve = curve;

      const lowF = ctx.createBiquadFilter();
      lowF.type = 'lowpass';
      lowF.frequency.setValueAtTime(240, now);
      lowF.frequency.exponentialRampToValueAtTime(120, now + dur);

      const gritF = ctx.createBiquadFilter();
      gritF.type = 'bandpass';
      gritF.frequency.setValueAtTime(980, now);
      gritF.frequency.exponentialRampToValueAtTime(420, now + dur);
      gritF.Q.value = 0.5;

      const master = ctx.createGain();
      master.gain.setValueAtTime(0.001, now);
      master.gain.linearRampToValueAtTime(0.92 * vol, now + 0.08);
      master.gain.setValueAtTime(0.88 * vol, now + 1.1);
      master.gain.exponentialRampToValueAtTime(0.001, now + dur);

      noiseSrc.connect(shaper);
      shaper.connect(lowF);
      shaper.connect(gritF);
      lowF.connect(master);
      gritF.connect(master);
      master.connect(this.audioOut);

      noiseSrc.start(now);
      noiseSrc.stop(now + dur + 0.05);
    }

    // Реалистичный звук взрыва перехвата: мощный громкий взрыв с шорохом в атмосфере (< 100 км)
    // и более тихий, приглушённый кинетический удар за пределами атмосферы (>= 100 км)!
    // Громкость звука по плотности воздуха на высоте источника; выше 100 км — тишина (vacuumSilence)
    _airSoundK(altKm) {
      const C = SOUND_AIR_CONFIG;
      const k = altKm <= C.fullAltKm ? 1 : Math.exp(-(altKm - C.fullAltKm) / C.scaleKm);
      if (!C.vacuumSilence) return Math.max(C.floor, k);
      const v = Math.min(1, Math.max(0, (altKm - C.fadeFromKm) / (C.silentAltKm - C.fadeFromKm)));
      return Math.max(C.floor, k) * (1 - v * v * (3 - 2 * v));
    }

    _playInterceptExplosionSound(pos, isMiss) {
      if (!this.soundEnabled || this.timeScale === 0) return;
      const d = this.camera.position.distanceTo(pos);
      const maxHearDist = 50.0 * window.KM_TO_UNITS; // Строго до 50 км (15 км громче 30 км, 30 км громче 50 км, дальше 50 км — тишина!)
      if (d >= maxHearDist) return;

      this._ensureRocketAudio();
      if (!this.audioCtx) return;

      const ctx = this.audioCtx;
      const now = ctx.currentTime;
      const altKm = pos.y / window.KM_TO_UNITS;
      const isSpace = altKm >= 100;

      const prox = Math.max(0, 1 - d / maxHearDist);
      const distGain = Math.pow(prox, 1.85);
      // В атмосфере — максимально громкий и мощный взрыв; в космосе — слышимый, но заметно тише (0.42×)
      const envMult = isSpace ? 0.42 : 1.0;
      const trailerSfxMult = this.trailerRunning ? 0.38 : 1.0;
      const airK = this._airSoundK(altKm);
      const vol = distGain * envMult * trailerSfxMult * airK;
      if (vol <= 0.01) return;
      // В разреженном воздухе взрыв глухой: всё идёт через low-pass
      const out = ctx.createBiquadFilter();
      out.type = 'lowpass';
      out.frequency.value = airK > 0.95 ? 20000 : 160 + 2400 * airK;
      out.connect(this.audioOut);

      // 1. Ударная басовая волна взрыва (мгновенный мощный хлопок)
      const boomOsc = ctx.createOscillator();
      const boomGain = ctx.createGain();
      boomOsc.type = 'sine';
      boomOsc.frequency.setValueAtTime(isSpace ? 95 : 135, now);
      boomOsc.frequency.exponentialRampToValueAtTime(22, now + (isSpace ? 0.35 : 0.55));
      boomGain.gain.setValueAtTime(0.001, now);
      boomGain.gain.linearRampToValueAtTime(1.0 * vol, now + 0.012);
      boomGain.gain.exponentialRampToValueAtTime(0.001, now + (isSpace ? 0.55 : 0.85));
      boomOsc.connect(boomGain);
      boomGain.connect(out);
      boomOsc.start(now);
      boomOsc.stop(now + 0.9);

      // 2. Плотный «шороховатый» раскат взрыва и разлёта осколков
      const dur = isSpace ? 1.45 : 2.55;
      const sr = ctx.sampleRate;
      const buf = ctx.createBuffer(1, Math.floor(sr * dur), sr);
      const ch = buf.getChannelData(0);
      let brown = 0;
      for (let i = 0; i < ch.length; i++) {
        const w = Math.random() * 2 - 1;
        brown = (brown + 0.1 * w) / 1.1;
        const crackle = Math.random() < (isSpace ? 0.015 : 0.05) ? (Math.random() * 2 - 1) * 2.0 : 0;
        ch[i] = Math.max(-1, Math.min(1, brown * 1.8 + w * 0.6 + crackle * 0.7));
      }

      const src = ctx.createBufferSource();
      src.buffer = buf;

      const shaper = ctx.createWaveShaper();
      const curve = new Float32Array(256);
      const drive = isSpace ? 2.0 : 3.6;
      for (let i = 0; i < 256; i++) {
        const x = (i * 2) / 256 - 1;
        curve[i] = Math.tanh(x * drive);
      }
      shaper.curve = curve;

      const filt = ctx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.setValueAtTime(isSpace ? 620 : 1750, now);
      filt.frequency.exponentialRampToValueAtTime(isSpace ? 90 : 140, now + dur);

      const master = ctx.createGain();
      master.gain.setValueAtTime(0.001, now);
      master.gain.linearRampToValueAtTime((isMiss ? 0.85 : 0.98) * vol, now + 0.018);
      master.gain.exponentialRampToValueAtTime(0.001, now + dur);

      src.connect(shaper);
      shaper.connect(filt);
      filt.connect(master);
      master.connect(out);

      src.start(now);
      src.stop(now + dur + 0.05);
    }

    // Фирменный резкий высокочастотный свист-рывок пуска ракеты «Тамир» (Железный купол)
    _playTamirLaunchSound(originPos, forceFull = false) {
      if (!this.soundEnabled || this.timeScale === 0) return;
      const d = this.camera.position.distanceTo(originPos);
      const maxHearDist = 3.5;
      if (!forceFull && d >= maxHearDist) return;

      this._ensureRocketAudio();
      if (!this.audioCtx) return;
      if (this.plumeAudio && !this.trailerRunning) return; // пуск слышен через plume-audio.js, когда звук долетит
      const ctx = this.audioCtx;
      const now = ctx.currentTime;
      const trailerSfxMult = this.trailerRunning ? 0.38 : 1.0;
      const vol = (forceFull ? 1.0 : Math.pow(Math.max(0, 1 - d / maxHearDist), 1.3)) * trailerSfxMult;

      const dur = 1.15;
      const sr = ctx.sampleRate;
      const buf = ctx.createBuffer(1, Math.floor(sr * dur), sr);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < ch.length; i++) {
        const w = Math.random() * 2 - 1;
        ch[i] = w * 0.75;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;

      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(2400, now);
      hp.frequency.exponentialRampToValueAtTime(920, now + dur);
      hp.Q.value = 1.1;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.95 * vol, now + 0.025);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);

      src.connect(hp);
      hp.connect(g);
      g.connect(this.audioOut);
      src.start(now);
      src.stop(now + dur + 0.05);
    }

    // Шлейфы ракет: кормим plume-audio.js живыми точками, он сам решает, что уже долетело до камеры
    _updatePlumeAudio(simDt, scale) {
      const A = this.plumeAudio;
      if (!A) return;
      if (!this.soundEnabled || this.trailerRunning) { A.mute(); return; }
      A.begin(simDt);
      A.film = !!this.powerRunning || !this._simFxOn(); // кино-сцены звучат по-прежнему
      if (this.interceptAudio) this.interceptAudio.game = this._simFxOn();
      if (simDt > 0) {
        for (let i = 0; i < this.threats.length; i++) {
          const t = this.threats[i];
          const m = t.modelType;
          if (!t.alive || t.stageSeparated || t.noSmoke || !t.currentPos || (m !== 'ballistic' && m !== 'ghadr' && m !== 'rocket')) continue;
          const p = t.currentPos;
          // «Град» на нисходящей ветви идёт без двигателя: синтезированный рёв с колебаниями не накладывается на запись взрыва
          const falling = m === 'rocket' && p.y < t._sndY;
          t._sndY = p.y;
          if (falling && this._simFxOn()) { A.drop(t); continue; }
          const power = m === 'rocket' && t.elapsedSim >= 3.5 ? Math.max(0.2, 1 - (t.elapsedSim - 3.5) / 1.5) : 1;
          A.feed(t, p.x, p.y, p.z, m === 'rocket' ? 'rocket' : m === 'ghadr' ? 'ballisticMid' : 'ballisticSpace', power, t.id === this.focusedThreatId, this.camera.position, window.KM_TO_UNITS);
        }
        for (const t of this.threats) { // стартовые ускорители БПЛА и крылатой ракеты: рёв, пока горит топливо
          if (!t.rail || !t.alive || !t.currentPos || t.elapsedSim >= t.boosterSec) continue;
          const p = t.currentPos;
          A.feed(t, p.x, p.y, p.z, t.modelType + '-rato', Math.min(1, 0.4 + (t.boosterSec - t.elapsedSim) / 0.7), t.id === this.focusedThreatId, this.camera.position, window.KM_TO_UNITS);
        }
        for (let i = 0; i < this.interceptors.length; i++) {
          const ic = this.interceptors[i];
          if (!ic.alive || !ic.system) continue;
          const sid = ic.system.typeId || ic.system.id;
          if (sid !== 'arrow-3' && sid !== 'arrow-2' && sid !== 'davids-sling' && sid !== 'iron-dome') continue;
          const spent = ic.burnout ? Math.max(0, 1 - (ic.elapsedSim - ic.burnout) / 0.8) : 1; // «Хец-2» после выгорания: рёв стихает; ноль идёт в историю, чтобы тишина дошла до камеры со скоростью звука
          if (spent <= 0 && (ic.id === this.focusedThreatId || (ic._plumeTrack && ic._plumeTrack.near))) continue; // рядом с камерой голос снимается сразу
          const power = sid === 'arrow-3' && ic.stage2Sep ? 0.08 : sid === 'arrow-2' && ic.stage1Sep ? 0.6 * spent : sid === 'davids-sling' && ic.stage1Sep ? 0.8 : 1;
          A.feed(ic, ic.pos.x, ic.pos.y, ic.pos.z, sid, power, ic.id === this.focusedThreatId || !!(this.power4 && this.power4.followed === ic), this.camera.position, window.KM_TO_UNITS);
        }
      }
      const slow = !!this.powerRunning || (scale > 0 && scale < 0.99);
      if (!this._airSoundFn) this._airSoundFn = (altKm) => this._airSoundK(altKm);
      A.end(simDt, this.camera, window.KM_TO_UNITS, slow, this._airSoundFn);
    }

    // Громкость мотора БПЛА на расстоянии d (единицы сцены)
    _uavBuzz(d) {
      return d < UAV_BUZZ_DIST ? Math.pow(1 - d / UAV_BUZZ_DIST, 2) * 0.24 : 0;
    }

    _soundDelayOn() {
      const C = window.INTERCEPT_AUDIO_CONFIG;
      return !this.powerRunning && !this.trailerRunning && this._simFxOn() && !(C && !C.speedOfSoundEnabled);
    }

    // Крылатые, БПЛА и горящие боеголовки, какими их слышно сейчас: с запаздыванием по скорости звука.
    // Без задержки — то, за чем летит камера, а также кино-сцены и выключенная «Задержка звука»
    _heardThreats() {
      const out = [], T = this._sndClock, U = window.KM_TO_UNITS, cam = this.camera.position, delay = this._soundDelayOn() && !!window.SoundTrail;
      const trails = this._sndTrails || (this._sndTrails = []);
      for (const s of trails) s.on = false;
      for (const t of this.threats) {
        const m = t.modelType, warhead = m === 'ballistic' || m === 'ghadr';
        if (!t.alive || !(warhead ? t.t > 0.55 : m === 'uav' || (m === 'cruise' && !t.stageSeparated))) continue;
        const pos = t.currentPos || this._threatPosAt(t, Math.min(1, t.t)), speed = t.currentSpeedKmS || 0;
        const motor = t.rail ? window.FlyerModels.motorLevel(t) : 1; // мотор слышен, когда догорает ускоритель
        if (!delay) { out.push({ id: t.id, m, x: pos.x, y: pos.y, z: pos.z, speed, motor }); continue; }
        let s = t._snd;
        if (!s || trails.indexOf(s) < 0) { s = t._snd = new window.SoundTrail(t.id, m === 'cruise' ? 85 : 25); s.m = m; trails.push(s); }
        s.push(T, pos.x, pos.y, pos.z, speed, motor);
        s.on = true;
      }
      if (!trails.length) return out;
      for (const s of trails) {
        const q = !delay ? null : s.owner === this.focusedThreatId ? (s.on ? s.live : null) : s.hear(cam, T, U);
        if (q) out.push({ id: s.owner, m: s.m, x: q.x, y: q.y, z: q.z, speed: q.speed, lag: T - q.sec, motor: q.extra });
      }
      this._sndTrails = trails.filter((s) => delay && (s.on || (!s.over && T - s.live.sec < s.keep)));
      return out;
    }

    _updateBallisticAudio(simDt = 0) {
      this._sndClock = (this._sndClock || 0) + simDt;
      if (this.uavImpactAudio) this.uavImpactAudio.setPaused(this.timeScale === 0);
      if (this.cruiseImpactAudio) this.cruiseImpactAudio.setPaused(this.timeScale === 0);
      if (this.ballisticImpactAudio) this.ballisticImpactAudio.setPaused(this.timeScale === 0);
      if (this.stageImpactAudio) this.stageImpactAudio.setPaused(this.timeScale === 0);
      if (!this.soundEnabled || this.timeScale === 0) {
        if (this.audioCtx) {
          if (this.rocketAudio) this.rocketAudio.masterGain.gain.setTargetAtTime(0, this.audioCtx.currentTime, 0.08);
          if (this.uavAudio) this.uavAudio.masterGain.gain.setTargetAtTime(0, this.audioCtx.currentTime, 0.08);
          if (this.reentryAudio) this.reentryAudio.silence(0.08);
          if (this.stageFallAudio) this.stageFallAudio.silence(0.08);
          if (this.plumeAudio) this.plumeAudio.mute();
        }
        return;
      }
      // двигатели ракет озвучивает plume-audio.js; здесь остаются крылатые, БПЛА и вход боеголовки (трейлер — по-старому)
      const plume = !!this.plumeAudio && !this.trailerRunning;

      // 3. Рёв боеголовок «Гадр» и «Шахаб-3», горящих в атмосфере: сила по скорости и плотности воздуха, слышно до 4 км
      const maxReentryDist = 4.0 * window.KM_TO_UNITS;
      let bestReentryVol = 0;
      let bestReentry = null;
      const heard = (this._heard = this._heardThreats()), camAt = this.camera.position;
      for (const t of heard) {
        if (t.m !== 'ballistic' && t.m !== 'ghadr') continue;
        const pos = t, speed = t.speed;
        const d = Math.hypot(t.x - camAt.x, t.y - camAt.y, t.z - camAt.z);
        if (d >= maxReentryDist) continue;
        const k = window.ReentrySound.strength(pos.y / window.KM_TO_UNITS, speed);
        const near = 1 - d / maxReentryDist;
        const vol = Math.pow(near, 2) * Math.pow(k, 0.8) * REENTRY_VOLUME;
        if (vol > bestReentryVol) {
          bestReentryVol = vol;
          bestReentry = { k, near, speed };
        }
      }

      // 1. Ракетные двигатели («Гадр», «Шахаб-3», «РСЗО», «Хец-2», «Хец-3» до 3-й ступени)
      const maxHearDist = 1.8; // ~7 км — при небольшом отдалении звук полностью стихает
      let bestVol = 0;
      let bestProx = 0;
      let isMlrsTone = false;
      let isTamirTone = false;
      let bestCoast = 0; // 0 — горит двигатель, 1 — РСЗО летит по инерции (только свист воздуха)

      // 2. Характерное жужжание БПЛА Shahed-136 («мопед»)
      const maxUavDist = UAV_BUZZ_DIST;
      let bestUavVol = 0;
      let bestUav = null;

      const engines = heard.filter((q) => q.m === 'uav' || q.m === 'cruise').map((q) => ({ modelType: q.m, currentPos: q, alive: true, elapsedSim: 0 }));
      if (!plume) for (const t of this.threats) if (t.modelType !== 'uav' && t.modelType !== 'cruise') engines.push(t);
      for (const t of engines) {
        if (!t.alive) continue;
        const pos = t.currentPos || this._threatPosAt(t, Math.min(1, t.t));
        const d = this.camera.position.distanceTo(pos);

        if (t.modelType === 'uav') {
          if (d < maxUavDist) {
            const vol = this._uavBuzz(d) * (pos.motor ?? 1);
            if (vol > bestUavVol) {
              bestUavVol = vol;
              bestUav = { d, q: pos };
            }
          }
          continue;
        }

        if (t.stageSeparated) continue;
        if (t.modelType !== 'ballistic' && t.modelType !== 'ghadr' && t.modelType !== 'rocket' && t.modelType !== 'cruise') continue;
        if (plume && t.modelType !== 'cruise') continue;
        // крылатая ракета (средний класс) слышна дальше: ~24 км
        const wide = t.modelType === 'cruise' && !this.powerRunning && !this.trailerRunning;
        const hear = wide ? 6 : maxHearDist;
        if (d < hear) {
          const prox = Math.max(0, 1 - d / hear);
          const isMlrs = t.modelType === 'rocket';
          const isMlrsCoast = isMlrs && t.elapsedSim >= 3.5;
          const isCruise = t.modelType === 'cruise';
          // После 5 с у РСЗО двигатель гаснет — остаётся тихий свист трения воздуха; у крылатой ракеты — тихий ровный звук ТРД
          // выгорание: рокот плавно уходит за 3,5–5 с, дальше только тихий свист
          const coastK = isMlrsCoast ? Math.min(1, (t.elapsedSim - 3.5) / 1.5) : 0;
          const baseMult = isCruise
            ? wide ? 0.3 : 0.14
            : isMlrsCoast
              ? 0.44 + (0.09 - 0.44) * coastK
              : isMlrs
                ? 0.44
                : t.elapsedSim < 8
                  ? 0.68
                  : 0.48;
          const vol = Math.pow(prox, 2.2) * baseMult * (pos.motor ?? 1) * this._airSoundK(pos.y / window.KM_TO_UNITS);
          if (vol > bestVol) {
            bestVol = vol;
            bestProx = prox;
            isMlrsTone = isMlrs || isCruise;
            bestCoast = coastK;
          }
        }
      }

      for (const ic of this.interceptors) {
        if (plume || !ic.alive || !ic.system || ic.burnout) continue;
        const sid = ic.system.typeId || ic.system.id;
        if (sid !== 'arrow-3' && sid !== 'arrow-2' && sid !== 'davids-sling' && sid !== 'iron-dome') continue;
        const d = this.camera.position.distanceTo(ic.pos);
        const hearLim = sid === 'iron-dome' ? 2.6 : maxHearDist;
        if (d < hearLim) {
          const prox = Math.max(0, 1 - d / hearLim);
          // Хец-3: 1-я ступень 100%, 2-я ступень 55%, 3-я ступень (Kill Vehicle) — еле слышный тихий свист (8%)!
          // Хец-2: 1-я ступень 100%, 2-я ступень 55%; Праща Давида: 72%; Железный купол (Тамир): чёткий 95%
          const stageMult =
            sid === 'arrow-3' && ic.stage2Sep
              ? 0.08
              : sid === 'iron-dome'
                ? 0.95
                : sid === 'davids-sling'
                  ? 0.72
                  : ic.stage1Sep
                    ? 0.55
                    : 1.0;
          const vol = Math.pow(prox, 1.9) * (ic.elapsedSim < 6 ? 0.78 : 0.62) * stageMult * this._airSoundK(ic.pos.y / window.KM_TO_UNITS);
          if (vol > bestVol) {
            bestVol = vol;
            bestProx = prox;
            isTamirTone = sid === 'iron-dome';
            isMlrsTone = (sid === 'arrow-3' && ic.stage2Sep) || sid === 'davids-sling';
            bestCoast = 0;
          }
        }
      }

      // БПЛА уже упал, но звук удара ещё в пути: мотор слышен, пока удар не дойдёт до камеры
      if (this.uavImpactAudio && window.UAV_IMPACT_AUDIO_CONFIG.engineHold) {
        const P = this.uavImpactAudio.pool;
        for (let i = 0; i < P.length; i++) {
          if (!P[i].on) continue;
          const d = this.camera.position.distanceTo(this._uavImpactPos.set(P[i].x, P[i].y, P[i].z)), vol = this._uavBuzz(d);
          if (vol > bestUavVol) { bestUavVol = vol; bestUav = null; }
        }
      }

      if (this.trailerRunning) {
        bestVol *= 0.38;
        bestUavVol *= 0.38;
      }

      const stageFall = window.StageFallAudio ? window.StageFallAudio.pick(this) : null;
      if (bestVol > 0.002 || bestUavVol > 0.002 || bestReentryVol > 0.002 || stageFall) {
        this._ensureRocketAudio();
      }
      if (!this.audioCtx) return;
      const now = this.audioCtx.currentTime;

      if (this.reentryAudio) {
        if (bestReentryVol <= 0.002) this.reentryAudio.silence();
        else this.reentryAudio.set(bestReentryVol, bestReentry.k, bestReentry.near, bestReentry.speed);
      }
      if (this.stageFallAudio) this.stageFallAudio.play(stageFall);

      if (this.rocketAudio) {
        if (bestVol <= 0.002) {
          this.rocketAudio.masterGain.gain.setTargetAtTime(0, now, 0.1);
        } else {
          this.rocketAudio.masterGain.gain.setTargetAtTime(bestVol, now, 0.06);
          const rumbleBase = isTamirTone ? 240 : isMlrsTone ? 160 : 90;
          const roarBase = isTamirTone ? 980 : isMlrsTone ? 540 : 260;
          this.rocketAudio.rumbleFilter.frequency.setTargetAtTime(rumbleBase + bestProx * 180, now, 0.08);
          this.rocketAudio.roarFilter.frequency.setTargetAtTime(bestCoast > 0 ? roarBase + bestProx * 560 + (1700 - roarBase - bestProx * 560) * bestCoast : roarBase + bestProx * 560, now, 0.08);
          // пассивный участок: низкий рокот выключается, шум сужается в мягкий свист
          this.rocketAudio.rumbleGain.gain.setTargetAtTime(1.35 * (1 - bestCoast), now, 0.25);
          this.rocketAudio.roarFilter.Q.setTargetAtTime(0.65 + 2.8 * bestCoast, now, 0.25);
        }
      }

      const cut = this._uavEngineCut;
      this._uavEngineCut = 0;
      if (this.uavAudio && cut > bestUavVol) { // удар дошёл: мотор обрывается за 15 мс, остаются только другие БПЛА
        const g = this.uavAudio.masterGain.gain, end = now + window.UAV_IMPACT_AUDIO_CONFIG.engineCutSec, v = g.value;
        g.cancelScheduledValues(now);
        g.setValueAtTime(v, now);
        g.linearRampToValueAtTime(bestUavVol > 0.002 ? Math.min(v, bestUavVol) : 0, end);
        this._uavCutUntil = end;
      } else if (this.uavAudio && now >= this._uavCutUntil) {
        if (bestUavVol <= 0.002) {
          this.uavAudio.masterGain.gain.setTargetAtTime(0, now, 0.1);
        } else {
          this.uavAudio.masterGain.gain.setTargetAtTime(bestUavVol, now, 0.06);
          const q = bestUav && bestUav.q, U = window.KM_TO_UNITS, agl = (p) => ((p.y - this.getTerrainY(p.x, p.z)) / U) * 1000;
          if (q) this.uavAudio.update(bestUav.d / U, q, camAt, simDt, q.id === this.focusedThreatId, agl(q), agl(camAt), U);
        }
      }
    }

    _focusOnLauncher(launcher, snapNow = false) {
      this._lookOn = false;
      if (!launcher) return;
      this.unfollowThreat();
      if (launcher.root) launcher.root.updateMatrixWorld(true);
      const groundY = this.getTerrainY(launcher.basePos.x, launcher.basePos.z);
      const fwdX = Math.sin(launcher.yaw || 0);
      const fwdZ = Math.cos(launcher.yaw || 0);
      // Эстетичные кинематографичные статичные ракурсы пусков (уровень глаз + боковой 3/4 профиль: видна вся ПУ, горизонт, небо и диагональный вылет!)
      if (launcher.kind === 'rocket') {
        this.targetCam.targetX = launcher.basePos.x + fwdX * 0.0018;
        this.targetCam.targetZ = launcher.basePos.z + fwdZ * 0.0018;
        this.targetCam.targetY = groundY + 0.0036;
        this.targetCam.distance = 0.0082;
        this.targetCam.pitch = 0.05;
        this.targetCam.yaw = launcher.yaw + 0.92;
      } else if (launcher.kind === 'drone') {
        // «Шахед-136» на белом пикапе: низкий боковой 3/4 ракурс, пикап крупно справа внизу, БПЛА уходит по диагонали в небо
        this.targetCam.targetX = launcher.basePos.x + fwdX * 0.0012;
        this.targetCam.targetZ = launcher.basePos.z + fwdZ * 0.0012;
        this.targetCam.targetY = groundY + 0.0031;
        this.targetCam.distance = 0.0036;
        this.targetCam.pitch = 0.03;
        this.targetCam.yaw = launcher.yaw + 1.12;
      } else if (launcher.kind === 'cruise') {
        // «Сумар» на трёхосном грузовике: тот же ракурс, но дальше — машина почти вдвое длиннее
        this.targetCam.targetX = launcher.basePos.x + fwdX * 0.0017;
        this.targetCam.targetZ = launcher.basePos.z + fwdZ * 0.0017;
        this.targetCam.targetY = groundY + 0.0031;
        this.targetCam.distance = 0.0056;
        this.targetCam.pitch = 0.03;
        this.targetCam.yaw = launcher.yaw + 1.10;
      } else {
        this.targetCam.targetX = launcher.basePos.x;
        this.targetCam.targetZ = launcher.basePos.z;
        this.targetCam.targetY = groundY + 0.0056;
        this.targetCam.distance = 0.0150;
        this.targetCam.pitch = 0.06;
        this.targetCam.yaw = launcher.yaw + 0.85;
      }
      if (snapNow) {
        this.camState = { ...this.targetCam };
        const horiz = Math.cos(this.camState.pitch) * this.camState.distance;
        const cx = this.camState.targetX + Math.sin(this.camState.yaw) * horiz;
        const cz = this.camState.targetZ + Math.cos(this.camState.yaw) * horiz;
        const cy = Math.max(
          this.getTerrainY(cx, cz) + 0.0038,
          this.camState.targetY + Math.sin(this.camState.pitch) * this.camState.distance
        );
        this.camera.position.set(cx, cy, cz);
        this.camera.lookAt(this.camState.targetX, this.camState.targetY, this.camState.targetZ);
        this._updateDynamicTiles(this.camState.distance);
      }
    }

    _buildCityMarkers() {
      this.cityLabels = [];
      window.ISRAEL_CITIES.forEach((c) => {
        const pos = window.latLonToXZ(c.lat, c.lon);
        const dotGeo = new THREE.SphereGeometry(0.65, 10, 10);
        const dotMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
        const dot = new THREE.Mesh(dotGeo, dotMat);
        dot.position.set(pos.x, 0.7, pos.z);
        this.scene.add(dot);
      });
    }

    _updateDomeHighlight() {
      if (this.rangeRingsGroup) {
        this.rangeRingsGroup.visible = this.showDomes && this.systems.length > 0;
      }
      Object.values(this.domeObjects).forEach(({ group, shell, wire, baseRing, label, sys }) => {
        const layerEnabled = !!this.visibleLayers[sys.id];
        const domeVisible = this.showDomes || !!(this.individualDomes && this.individualDomes[sys.id]);
        group.visible = layerEnabled && domeVisible;
        const isSel = sys.id === this.selectedSystemId;
        shell.material.opacity = isSel ? 0.07 : 0.02;
        wire.material.opacity = isSel ? 0.22 : 0.075;
        baseRing.material.opacity = isSel ? 0.65 : 0.25;
        label.visible = layerEnabled && domeVisible && this.showLabels;
      });
      if (this.batteryMarkers) {
        Object.values(this.batteryMarkers).forEach(({ outerMat, coreMat, label, sys }) => {
          const enabled = !!this.visibleLayers[sys.id];
          outerMat.opacity = enabled ? 0.95 : 0.28;
          coreMat.opacity = enabled ? 0.95 : 0.28;
          label.material.opacity = enabled ? 0.92 : 0.35;
        });
      }
    }

    // Один палец двигает карту, но при слежении за ракетой и вплотную к технике вращает камеру вокруг неё
    _touchPans(e) {
      return !!(
        this.touchUi &&
        e.pointerType !== 'mouse' &&
        this.touchMode === 'pan' &&
        !this.focusedThreatId &&
        this.targetCam.distance > 0.5
      );
    }

    // Осмотр с места доступен в свободном полёте; при слежении за ракетой и в кинокадре перехвата — орбита вокруг цели
    _canLookInPlace() {
      return !this.focusedThreatId && !this.savedCamBeforeSlowMo && !this.trailerRunning;
    }

    // Поворот взгляда без смещения камеры: меняются только yaw/pitch; точка, на которую смотрим, пересчитывается
    // в _applyLookAnchor из прибитой позиции камеры. Скорость — угол обзора на высоту окна: сцена идёт ровно за курсором
    _lookDrag(dx, dy) {
      const C = this.camCtl;
      if (!this._lookOn) this._startLook();
      // Чувствительность падает вместе с FOV: tan(fov/2)/tan(baseFov/2); Alt — точный режим
      const fovK = Math.tan((this.camera.fov * Math.PI) / 360) / Math.tan((C.baseFovDeg * Math.PI) / 360);
      const k = C.baseLookRadPerPx * C.lookSensitivity * fovK * (this.keys.has('AltLeft') || this.keys.has('AltRight') ? C.slowMultiplier : 1);
      const lim = (C.lookPitchLimitDeg * Math.PI) / 180;
      this.targetCam.yaw += CAMERA_LOOK_DRAG_SIGN * (C.invertLookX ? -1 : 1) * dx * k;
      this.targetCam.pitch = Math.max(-lim, Math.min(lim, this.targetCam.pitch - CAMERA_LOOK_DRAG_SIGN * (C.invertLookY ? -1 : 1) * dy * k));
    }

    // Начало осмотра: позиция прибивается, yaw/pitch/дистанция берутся из фактического вектора взгляда камеры
    // (после подъёма над склоном он может отличаться от camState), накопленная инерция гасится — первый рывок исключён
    _startLook() {
      const cam = this.camera;
      this._lookOn = true;
      this._lookP.copy(cam.position);
      this._lookTC = this.targetCam;
      const d = cam.getWorldDirection(this._camDir);
      let yaw = Math.atan2(-d.x, -d.z);
      yaw += Math.round((this.camState.yaw - yaw) / (Math.PI * 2)) * Math.PI * 2;
      const pitch = Math.asin(Math.max(-1, Math.min(1, -d.y)));
      const dist = Math.hypot(this.camState.targetX - cam.position.x, this.camState.targetY - cam.position.y, this.camState.targetZ - cam.position.z);
      const D = Math.max(0.0012, Math.min(620, dist || this.camState.distance));
      this.targetCam.yaw = this.camState.yaw = yaw;
      this.targetCam.pitch = this.camState.pitch = pitch;
      this.targetCam.distance = this.camState.distance = D;
      this._lookSmYaw = yaw;
      this._lookSmPitch = pitch;
      this._lookSmFor = this.targetCam; // двойной фильтр только для осмотра мышью: сцены Power включают осмотр сами
      this._applyLookAnchor(this.targetCam);
      this._applyLookAnchor(this.camState);
    }

    // Высота камеры над рельефом (мировые единицы) и опорная высота для скоростей
    _camAltRef() {
      const C = this.camCtl;
      const p = this.camera.position;
      const h = p.y - this.getTerrainY(p.x, p.z);
      const K = window.KM_TO_UNITS;
      return Math.max(C.altRefMinKm * K, Math.min(C.altRefMaxKm * K, h));
    }

    // Полёт клавишами с инерцией: скорость плавно (тот же damping, реальный dt) догоняет желаемую и гаснет после
    // отпускания; позиция ограничена картой, рельефом + minAltKm и потолком maxAltKm. Без аллокаций
    _integrateKeyMove(dt) {
      const v = this._keyVel || (this._keyVel = { x: 0, y: 0, z: 0 });
      const d = this._keyDes;
      if (!this._lookOn) {
        v.x = v.y = v.z = 0;
        this._wheelPend = 0;
        return;
      }
      // Колесо в режиме полёта: остаток пути вдоль взгляда выбирается плавно (~0,25 с)
      const wp = this._wheelPend || 0;
      if (wp !== 0) {
        const s = Math.abs(wp) < 1e-6 ? wp : wp * (1 - Math.exp(-12 * dt));
        this._wheelPend = wp - s;
        const dir = this.camera.getWorldDirection(this._camDir);
        const Cw = this.camCtl;
        const Pw = this._lookP;
        Pw.x = Math.max(-420, Math.min(480, Pw.x + dir.x * s));
        Pw.z = Math.max(-360, Math.min(380, Pw.z + dir.z * s));
        Pw.y = Math.max(this.getTerrainY(Pw.x, Pw.z) + Cw.minAltKm * window.KM_TO_UNITS, Math.min(Cw.maxAltKm * window.KM_TO_UNITS, Pw.y + dir.y * s));
      }
      const k = 1 - Math.exp(-this._camLambda() * 1.4 * dt);
      v.x += (d.x - v.x) * k;
      v.y += (d.y - v.y) * k;
      v.z += (d.z - v.z) * k;
      if (!d.on && Math.abs(v.x) + Math.abs(v.y) + Math.abs(v.z) < 1e-7) {
        v.x = v.y = v.z = 0;
        return;
      }
      const C = this.camCtl;
      const K2U = window.KM_TO_UNITS;
      const P = this._lookP;
      P.x = Math.max(-420, Math.min(480, P.x + v.x * dt));
      P.z = Math.max(-360, Math.min(380, P.z + v.z * dt));
      P.y = Math.max(this.getTerrainY(P.x, P.z) + C.minAltKm * K2U, Math.min(C.maxAltKm * K2U, P.y + v.y * dt));
    }

    // Шаг авто-отъезда (реальный dt): framingRadius по ТЕКУЩЕМУ размеру оболочки (с вытяжением), видимой части вуали
    // и разлёта обломков; дистанция — по меньшему углу обзора; «храповик» — только назад, без возврата вперёд
    _stepExoDolly(dt) {
      const dl = this._dolly;
      const h = dl.h;
      const cfg = EXO_INTERCEPT_HALO_CONFIG;
      const D = EXO_DOLLY_CONFIG;
      const U = window.KM_TO_UNITS;
      if (!h || !h.group.visible) {
        this._endExoDolly(false);
        return;
      }
      // Пока длится рост — замедление не кончается; после — ещё ~0,8 с плавного торможения к последней цели и выход на месте
      if (!dl.ending && h.age < h.p.shellLife * D.growthFrac) this.slowMoHoldTimer = Math.max(this.slowMoHoldTimer, 0.5);
      else if (!dl.ending) {
        dl.ending = true;
        this.slowMoHoldTimer = D.exitSec;
      }
      // Вход: темп плавно (smoothstep, 0,5 с по часам) переходит от замедления удара (0,32×) к темпу сцены
      if (this.timeScale !== 0) dl.rampT = Math.min(1, dl.rampT + Math.min(dt, 0.05) / 0.5);
      const qi = dl.rampT * dl.rampT * (3 - 2 * dl.rampT);
      if (!dl.ending) dl.scale = dl.scaleStart * Math.pow(dl.scale0 / dl.scaleStart, qi);
      // Выход: темп плавно (smoothstep по оставшемуся времени) возвращается к обычному 1×, без рывка
      if (dl.ending) {
        const q = 1 - Math.max(0, Math.min(1, this.slowMoHoldTimer / D.exitSec));
        dl.scale = dl.scale0 + (1 - dl.scale0) * q * q * (3 - 2 * q);
      }
      if (dl.ending && this.slowMoHoldTimer < 0.03) {
        this._endExoDolly(false);
        return;
      }
      const P = h.p;
      if (P.game) {
        // Обычная игра: дистанция — функция размера ореола и растёт медленнее него, поэтому на экране он только расширяется.
        // Прежний отъезд шёл по разлёту обломков (~7 км) и обгонял затормозивший газ: ореол в кадре сжимался втрое
        const G = cfg.game;
        const tanV = Math.tan((this.camera.fov * Math.PI) / 360);
        const far = (P.shellMax * (1 + (P.stretch - 1) * 0.8) * U) / (tanV * Math.min(1, this.camera.aspect) * G.frameFill);
        const e = this._gameHaloFront(P, h.age + Math.min(dt, 0.05) * dl.scale); // размер, который будет нарисован в этом кадре
        const want = Math.max(dl.d0 * (1 + 0.025 * e), (far * (1 - Math.exp(-G.dollyK * e))) / (1 - Math.exp(-G.dollyK)));
        this.camState.distance = this.targetCam.distance = Math.max(this.camState.distance, Math.min(D.maxDistKm * U, want));
        return;
      }
      const shellKm = this._exoLayerKm(cfg.shell, P.shellMax, P.shellLife, h.age);
      const veilKm = Math.min(this._exoLayerKm(cfg.veil, P.veilMax, P.veilLife, h.age), shellKm * D.veilWeight);
      const drag = cfg.debris.dragSec;
      const debrisKm = (P.debrisVmax || 0) * cfg.debris.coneSpeedMul * drag * (1 - Math.exp(-h.age / drag));
      const shift = 0; // взгляд не смещается по импульсу: чистый отъезд по той же линии (D.centerShift больше не применяется)
      // «Power»: кадр следует за самим гало (оболочка/вуаль), а не за стартовым радиусом вспышки — камера не уезжает раньше гало
      const R = (dl.withHalo
        ? Math.max(shellKm * (1 + (P.stretch - 1) * 0.85), veilKm * P.stretch, debrisKm)
        : Math.max(shellKm * (1 + (P.stretch - 1) * 0.85), veilKm * P.stretch, debrisKm, P.coreR) + shift) * U;
      // Центр кадра плавно смещается по импульсу — туда, куда уходит основная масса обломков
      dl.center.copy(h.origin).addScaledVector(h.dir, shift * U);
      const cam = this.camera;
      const vHalf = (cam.fov * Math.PI) / 360;
      const hHalf = Math.atan(Math.tan(vHalf) * cam.aspect);
      let raw = R / (Math.sin(Math.min(vHalf, hHalf)) * D.fillFactor);
      if (dl.withHalo) raw *= P.frameMul || 1;
      // «Хец-2»: камера отстаёт от роста (R^0.6) — видно, как облако расширяется, а не стоит одним размером
      if (dl.withHalo && P.sizeFollow < 1) raw *= Math.pow(Math.min(1, Math.max(0.05, R / (P.veilMax * P.stretch * U))), P.sizeFollow - 1);
      if (!dl.ending) dl.peak = Math.min(D.maxDistKm * U, Math.max(dl.peak, raw));
      if (this.timeScale === 0) return; // пауза: отъезд стоит, ручной осмотр работает
      // Первые доли секунды удара — почти на месте: темп отъезда нарастает по smoothstep от возраста гало
      const s = Math.min(1, h.age / D.impactHoldSimSec);
      // Ближе стартовой дистанции (кинокадр стоял в 100 м от точки встречи) — быстро, но плавно выходим на неё,
      // чтобы не оказаться внутри вспышки; дальше — медленный отъезд
      // Без переключения «близко/далеко»: быстрый выход из вспышки плавно перетекает в медленный отъезд,
      // а скорость отъезда сглажена (нет рывков при смене темпа и в конце сцены)
      const rdt = Math.min(dt, 0.05);
      const dKm = this.camState.distance / U;
      const wf = Math.max(0, Math.min(1, (dKm - D.minDistKm * 0.4) / (D.minDistKm * 0.8)));
      const wFar = wf * wf * (3 - 2 * wf);
      dl.endMul = (dl.endMul || 1) + ((dl.ending ? 2.5 : 1) - (dl.endMul || 1)) * (1 - Math.exp(-3 * rdt));
      const lam = 6 * qi * (1 - wFar) + D.pullBackLambda * s * s * (3 - 2 * s) * dl.endMul * wFar;
      const vDes = (dl.peak - this.camState.distance) * lam;
      // Разгон — быстрее, торможение — мягче: пока гало растёт, отъезд не «проседает» между фазами
      const vRate = vDes >= (dl.vel || 0) ? 5 : dl.ending ? 4 : 1.3;
      dl.vel = (dl.vel || 0) + (vDes - (dl.vel || 0)) * (1 - Math.exp(-vRate * rdt));
      // К конечной дистанции камера подходит по экспоненте, без упора в неё на ходу
      const peakRate = Math.max(0, dl.peak - (dl.peakPrev || dl.peak)) / Math.max(1e-3, rdt);
      dl.peakPrev = dl.peak;
      if (dKm > D.minDistKm * 1.2) dl.vel = Math.min(dl.vel, Math.max(0, dl.peak - this.camState.distance) * 2.2 + peakRate);
      const dPrev = this.camState.distance;
      this.camState.distance = Math.min(dl.peak, this.camState.distance + dl.vel * rdt);
      // «Power»: гало никогда не обгоняет камеру — кадр держит его целиком с первого мгновения роста
      // Вход в слежение — плавно за первые мгновения роста гало (пока оно ещё не проявилось), без скачка к начальному
      // радиусу оболочки; дальше камера всегда снаружи гало и держит его целиком
      const wIn = Math.min(1, h.age / 0.02);
      const want = dl.withHalo ? (dl.d0 + (raw - dl.d0) * wIn * wIn * (3 - 2 * wIn)) : 0;
      if (dl.withHalo && !dl.ending) {
        this.camState.distance = Math.max(dPrev, Math.min(D.maxDistKm * U, want));
        dl.vel = (this.camState.distance - dPrev) / Math.max(1e-3, rdt);
      }
      this.targetCam.distance = this.camState.distance;
    }

    // ── Сценарий «Power» ──
    // Сценарии «Power»: 1 — «Шахаб-3» / «Хец-3», 2 — «Гадр» / «Хец-2», 3 — РСЗО / «Железный купол»
    _powerScenario(kind) {
      // Поправки к POWER_SEQUENCE_CONFIG под темп конкретной ракеты (общая длина ~30 с, логика та же)
      if (kind === 2) return { kind: 2, threatKey: 'ballisticMid', sysId: 'arrow-2', launchers: () => (this.shahabLaunchers && this.shahabLaunchers.ballisticMid) || [], cfg: { jellyfishSlowFactor: 22, separationLeadKm: 1, cloudClear: 1, cloudClearR: [6, 10], afterHitRealSec: 2.7, groundDetail: 1, padBillow: true, jellyEaseSec: 2.8, jellySoft: 1, sepPuff: { radiusKm: 0.014, opacityMul: 3.2 }, separationHoldRealSec: 1.8, cruiseRealSec: 1.2, cruiseDistKm: 0.045, cruisePitch: -0.1, afterOrbitRadS: 0.06, cruiseYawOff: 0.85, launchPitch: 0.1 } };
      if (kind === 3) return { kind: 3, threatKey: 'rocket', sysId: 'iron-dome', launchers: () => this.mlrsLaunchers || [], cfg: { launchHoldSimSec: 3.0, warpAscent: 24, warpLambda: 7, cruiseWarpFixed: 6, completeHoldRealSec: 2.8, launchDistKm: 0.35, launchAimUpKm: 0.12, launchPitch: -0.3, launchMaxElevRad: 1.3, launchAimW: 0.45, cloudClear: 1, cloudClearR: [9, 14], cloudClearAll: true, ascentDistKm: 0.024, ascentDistPerKm: 0.0008, cruiseDistKm: 0.04, finaleDistUnits: 0.056, cutSepUnits: 0.03, afterPullUnits: 0.072, afterPullSec: 3.6 } };
      return { kind: 1, cfg: { afterHitRealSec: 5 }, threatKey: 'ballisticSpace', sysId: 'arrow-3', launchers: () => (this.shahabLaunchers && this.shahabLaunchers.ballisticSpace) || [] };
    }

    startPower(onState, kind = 1) {
      if (this.powerRunning) return;
      if (this.trailerRunning) this.stopTrailer(true);
      this._powerOnState = onState || null;
      this._powerInternal = true;
      if (this.power4 && this.power4.active) this.clearSimulation(); // сначала вернуть настройки, которые меняет Power 4
      const saved = { timeScale: this.timeScale > 0 ? this.timeScale : 1, cinematicIntercept: this.cinematicIntercept };
      this.clearSimulation();
      const sc = this._powerScenario(kind);
      const hasSys = this.systems.some((s) => (s.typeId || s.id) === sc.sysId);
      if (!hasSys || !sc.launchers().length) this.loadDefaultTemplate();
      const launcher = sc.launchers()[0] || null;
      this.cinematicIntercept = true; // финал — штатный замедленный перехват (и авто-отъезд Типа C в вакууме)
      this._lookOn = false;
      if (launcher) this._focusOnLauncher(launcher, true);
      this.solidPlume.billow = !!(sc.cfg && sc.cfg.padBillow);
      this.launchThreat(sc.threatKey, 0, false, null, launcher);
      this.solidPlume.billow = false;
      const th = this.threats[this.threats.length - 1] || null;
      this._powerInternal = false;
      if (!th) {
        this.cinematicIntercept = saved.cinematicIntercept;
        return;
      }
      this._power = { cfg: { ...POWER_SEQUENCE_CONFIG, ...(sc.cfg || {}) }, kind: sc.kind, staged: th.modelType === 'ballistic' || th.modelType === 'ghadr', saved, th, phase: 'LAUNCH_CLOSEUP', simT: 0, realT: 0, phaseReal: 0, sepReal: -1, prevAlt: th.currentPos ? th.currentPos.y / window.KM_TO_UNITS : 0, vy: 0, prevSep: -1, closing: 0, hx: Math.sin(launcher ? launcher.yaw || 0 : 0), hz: Math.cos(launcher ? launcher.yaw || 0 : 0) };
      this.powerRunning = true;
      this.setTimeScale(1);
      // Камера: чуть сбоку и снизу на установку, вне облака пыли
      this.targetCam.distance = this._power.cfg.launchDistKm * window.KM_TO_UNITS;
      this.targetCam.pitch = this._power.cfg.launchPitch !== undefined ? this._power.cfg.launchPitch : -0.04; // чуть снизу: взгляд немного вверх
      if (launcher) this.targetCam.targetY = this.getTerrainY(launcher.basePos.x, launcher.basePos.z) + this._power.cfg.launchAimUpKm * window.KM_TO_UNITS;
      this.camState = { ...this.targetCam };
      const c0 = this.targetCam;
      const h0 = Math.cos(c0.pitch) * c0.distance;
      this._power.aimX = c0.targetX;
      this._power.aimY = c0.targetY;
      this._power.aimZ = c0.targetZ;
      this._power.camX = c0.targetX + Math.sin(c0.yaw) * h0;
      this._power.camY = c0.targetY + Math.sin(c0.pitch) * c0.distance;
      this._power.camZ = c0.targetZ + Math.cos(c0.yaw) * h0;
      this._power.camUX = Math.sin(c0.yaw);
      this._power.camUZ = Math.cos(c0.yaw);
      this._power.camH0 = this._power.camH = Math.max(1e-4, h0);
      this._power.camY0 = this._power.camY;
      this._power.groundY = launcher ? this.getTerrainY(launcher.basePos.x, launcher.basePos.z) : 0;
      if (this._powerOnState) this._powerOnState(true, 1);
    }

    // «Power 4»: дневной залп над Хайфой, оркестровка штатных систем (power4.js)
    runPower4(opts) {
      if (this.trailerRunning) this.stopTrailer(true);
      if (this.powerRunning) this.stopPower('power4');
      this.clearSimulation();
      if (!this.power4) this.power4 = new window.Power4Director(this);
      const ts = this.timeScale > 0 ? this.timeScale : 1;
      this.setTimeScale(1);
      if (this.callbacks.onTimeScaleAuto) this.callbacks.onTimeScaleAuto(1);
      this.power4.start(opts || {});
      this.power4.savedTimeScale = ts;
      this._log('POWER 4 · Хайфа', 'Дневной залп, взгляд с земли на залив', '#38bdf8');
      if (this.onPower4State) this.onPower4State(true);
    }

    // keepCamera — сцена доиграла сама: взгляд остаётся на месте, как после Power 1–3
    stopPower4(keepCamera = false) {
      if (!this.power4 || !this.power4.active) return;
      this.power4.stop(keepCamera);
      if (this.timeScale === 1 && this.power4.savedTimeScale !== 1) { // темп, выбранный до сцены
        this.setTimeScale(this.power4.savedTimeScale);
        if (this.callbacks.onTimeScaleAuto) this.callbacks.onTimeScaleAuto(this.timeScale);
      }
      if (this.onPower4State) this.onPower4State(false);
    }

    stopPower(reason = 'user') {
      if (!this.powerRunning) return;
      const P = this._power;
      this.powerRunning = false;
      this._power = null;
      this.cinematicIntercept = P.saved.cinematicIntercept;
      const ts = this.timeScale === 0 ? 0 : P.saved.timeScale;
      this.setTimeScale(ts);
      if (this.focusedThreatId !== null) this.unfollowThreat();
      // Камера остаётся на месте, yaw/pitch берутся из фактического вектора взгляда — дальше свободный осмотр без рывка
      if (this._canLookInPlace() && !this.dragMode) this._startLook();
      if (this._powerOnState) this._powerOnState(false, ts, reason);
    }

    _powerAimDist(kc, km) {
      const tc = this.targetCam;
      tc.distance += (km * window.KM_TO_UNITS - tc.distance) * kc;
    }

    _powerAimYaw(kc, yaw, pitch, spring = true) {
      if (this.dragMode) return;
      const tc = this.targetCam;
      const P = this._power;
      let d = ((yaw - tc.yaw + Math.PI) % (Math.PI * 2)) - Math.PI;
      if (d < -Math.PI) d += Math.PI * 2;
      if (!spring || !P || !(P.rdt > 0)) {
        tc.yaw += d * kc;
        tc.pitch += (pitch - tc.pitch) * kc;
        if (P) P.yawV = P.pitchV = 0;
        return;
      }
      // Смена ракурса между фазами — критически демпфированной пружиной: поворот разгоняется и тормозит плавно
      const w = POWER_SEQUENCE_CONFIG.aimSpringOmega;
      const dt = P.rdt;
      P.yawV = (P.yawV || 0) + (w * w * d - 2 * w * (P.yawV || 0)) * dt;
      P.pitchV = (P.pitchV || 0) + (w * w * (pitch - tc.pitch) - 2 * w * (P.pitchV || 0)) * dt;
      tc.yaw += P.yawV * dt;
      tc.pitch += P.pitchV * dt;
    }

    _powerFollow(id) {
      this._powerInternal = true;
      this.followThreat(id, false);
      this._powerInternal = false;
    }

    // Шаг сценария (после расчёта кадра): фазы по реальным событиям симуляции, темп ограничен остатком до событий
    _updatePower(dt, simDt) {
      const P = this._power;
      const C = (P && P.cfg) || POWER_SEQUENCE_CONFIG;
      const U = window.KM_TO_UNITS;
      if (!P || this.timeScale === 0) return; // пауза пользователя: сценарий стоит вместе с симуляцией
      const rdt = Math.min(dt, 0.05);
      P.rdt = rdt;
      P.realT += rdt;
      P.phaseReal += rdt;
      P.simT += simDt;
      const th = P.th;
      if (P.realT > C.safetyTimeoutSec) return this.stopPower('timeout');
      const alt = th.currentPos ? th.currentPos.y / U : 0;
      if (simDt > 1e-6) {
        P.vy += ((alt - P.prevAlt) / simDt - P.vy) * Math.min(1, rdt * 4);
        P.prevAlt = alt;
      }
      const peakKm = (th.peakY || 0) / U;
      const sepAlt = Math.min(80, Math.max(15, peakKm * 0.92)); // та же высота отделения, что в физике (только чтение)
      const ic = this.interceptors.find((i) => i.alive && !(i.coast > 0) && i.threat === th) || null;
      // Остаток времени симуляции до ближайшего события, которое нельзя пролететь
      let remain = Infinity;
      let remainIc = Infinity; // отдельно до встречи с перехватчиком
      const vy = Math.max(0.05, P.vy);
      if (P.phase === 'ASCENT_TRACK_WARP' && alt < C.jellyfishStartAltKm) remain = Math.min(remain, (C.jellyfishStartAltKm - alt) / vy);
      if (P.staged && !th.stageSeparated) remain = Math.min(remain, Math.max(0, sepAlt - alt) / vy);
      if (ic && ic.mesh && th.currentPos) {
        const sep = ic.mesh.position.distanceTo(th.currentPos) / U;
        if (P.prevSep >= 0 && simDt > 1e-6) P.closing += ((P.prevSep - sep) / simDt - P.closing) * Math.min(1, rdt * 4);
        P.prevSep = sep;
        if (P.closing > 0.1) remainIc = sep / P.closing;
      }
      const evSec = 0.05 * C.minEventFrames;
      // До встречи с перехватчиком темп не снижается: момент встречи ловит штатное покадровое обнаружение кинокадра
      const cap = Math.max(0.35, remain / evSec);
      const kc = 1 - Math.exp(-C.camLambda * rdt);
      const tc = this.targetCam;
      const aimDist = this._powerAimDist;
      const aimYaw = this._powerAimYaw;
      // Курс ракеты (горизонтальная проекция направления к следующей точке)
      // (по смещению между кадрами — без вызовов, создающих векторы)
      if (th.alive && th.currentPos) {
        const cp = th.currentPos;
        if (P.px !== undefined) {
          const ddx = cp.x - P.px;
          const ddz = cp.z - P.pz;
          const dl = Math.hypot(ddx, ddz);
          if (dl > 1e-7) {
            P.hx += (ddx / dl - P.hx) * Math.min(1, rdt * 3);
            P.hz += (ddz / dl - P.hz) * Math.min(1, rdt * 3);
          }
        }
        P.px = cp.x;
        P.pz = cp.z;
      }
      const hl = Math.hypot(P.hx, P.hz) || 1;
      const hx = P.hx / hl;
      const hz = P.hz / hl;
      const rearYaw = Math.atan2(-hx, -hz) + 0.75; // сзади-сбоку в 3/4
      let warp = 1;
      if (P.phase === 'LAUNCH_CLOSEUP') {
        warp = 1;
        // Камера низко сбоку от установки, взгляд плавно переходит на уходящую ракету. Когда ракета уходит выше
        // ~22° над камерой, камера плавно отъезжает назад по той же линии и чуть поднимается — в кадре остаются
        // земля, дымный вал и ракета со шлейфом, а не одно небо
        if (th.currentPos) {
          const rise = Math.max(0, th.currentPos.y - P.groundY);
          const wantH = Math.max(P.camH0, rise / Math.tan(C.launchMaxElevRad));
          P.camH += (wantH - P.camH) * (1 - Math.exp(-2.5 * Math.min(simDt, 0.05)));
          P.camX = P.aimX + P.camUX * P.camH;
          P.camZ = P.aimZ + P.camUZ * P.camH;
          P.camY = P.camY0 + (P.camH - P.camH0) * C.launchRiseKmPerKm;
          const g = Math.max(0, Math.min(1, (P.simT - 0.6) / 2.4));
          const w = (C.launchAimW !== undefined ? C.launchAimW : 0.6) * g * g * (3 - 2 * g); // взгляд между установкой и ракетой: внизу земля и дымный вал, вверху уходящая ракета
          tc.targetX = P.aimX + (th.currentPos.x - P.aimX) * w;
          tc.targetY = P.aimY + (th.currentPos.y - P.aimY) * w;
          tc.targetZ = P.aimZ + (th.currentPos.z - P.aimZ) * w;
          const ox = P.camX - tc.targetX;
          const oy = P.camY - tc.targetY;
          const oz = P.camZ - tc.targetZ;
          tc.distance = Math.max(1e-4, Math.hypot(ox, oy, oz));
          tc.pitch = Math.asin(Math.max(-1, Math.min(1, oy / tc.distance)));
          if (Math.hypot(ox, oz) > 1e-6) tc.yaw = Math.atan2(ox, oz);
          const cs = this.camState;
          cs.targetX = tc.targetX;
          cs.targetY = tc.targetY;
          cs.targetZ = tc.targetZ;
          cs.distance = tc.distance;
          cs.pitch = tc.pitch;
          cs.yaw = tc.yaw;
        }
        if (P.simT >= C.launchHoldSimSec) {
          P.phase = 'ASCENT_TRACK_WARP';
          P.phaseReal = 0;
          const d0 = tc.distance;
          const y0 = tc.yaw;
          const p0 = tc.pitch;
          const cs0 = this.camState;
          const pre = new THREE.Vector3(cs0.targetX, cs0.targetY, cs0.targetZ); // один раз за прогон
          if (th.alive) this._powerFollow(th.id);
          // Центр кадра плавно (1,4 с) переезжает с точки взгляда старта на ракету: ни скачка позиции, ни поворота
          this._followGlide = { off: pre, age: 0, fromState: true }; // смещение = старый центр − фокус этого кадра
          // Слежение начинается ровно из текущего кадра, без скачка
          this.targetCam.distance = this.camState.distance = d0;
          this.targetCam.yaw = this.camState.yaw = y0;
          this.targetCam.pitch = this.camState.pitch = p0;
        }
      } else if (P.phase === 'ASCENT_TRACK_WARP') {
        // РСЗО: камера сначала догоняет снаряд, темп набирается после (иначе он улетает из кадра)
        warp = P.staged ? C.warpAscent : 1 + (C.warpAscent - 1) * Math.pow(Math.min(1, P.phaseReal / 2), 3);
        aimDist.call(this, kc, C.ascentDistKm + Math.max(0, alt - 2) * (C.ascentDistPerKm !== undefined ? C.ascentDistPerKm : 0.004));
        aimYaw.call(this, kc, rearYaw, 0.12);
        if (!P.staged) {
          // Без «медузы» и отделения (РСЗО): с пуском перехватчика — обычный кадр полёта и склейка в смотровую точку
          if (ic || !th.alive) {
            P.phase = 'INTERCEPT_CRUISE_WARP';
            P.phaseReal = 0;
          }
        } else if (alt >= C.jellyfishStartAltKm - 2) {
          P.phase = 'JELLYFISH_SHOWCASE';
          P.phaseReal = 0;
        }
      } else if (P.phase === 'JELLYFISH_SHOWCASE') {
        warp = C.jellyfishSlowFactor;
        {
          let jd = C.jellyfishDistKm * Math.min(1, 0.35 + (alt - C.jellyfishStartAltKm) / 30);
          if (C.jellyEaseSec) { // отъезд вместе с раскрытием конуса, а не раньше него: без пустого проноса
            const u = Math.min(1, P.phaseReal / C.jellyEaseSec);
            const d0 = C.ascentDistKm + Math.max(0, alt - 2) * (C.ascentDistPerKm !== undefined ? C.ascentDistPerKm : 0.004);
            jd = d0 * Math.pow(Math.max(1, jd / d0), u * u * (3 - 2 * u));
          }
          aimDist.call(this, kc, jd);
        }
        aimYaw.call(this, kc, Math.atan2(hz, -hx), -0.15); // сбоку и чуть снизу: веер читается на фоне тёмного неба
        if (th.stageSeparated || alt >= sepAlt - C.separationLeadKm) {
          P.phase = 'SEPARATION_ZOOM';
          P.phaseReal = 0;
        }
      } else if (P.phase === 'SEPARATION_ZOOM') {
        // До отделения подходим к корпусу при ~1×, на самом отделении — замедление
        warp = th.stageSeparated ? C.separationSlowFactor : 1;
        // Освещённый бок: камера со стороны Солнца, чуть позади по курсу
        const sun = this.atmosphereUniforms.uSunDir.value;
        aimDist.call(this, kc, C.separationDistKm);
        aimYaw.call(this, kc, Math.atan2(sun.x, sun.z) - 0.45 * Math.sign(hx * sun.z - hz * sun.x || 1), 0.08);
        if (th.stageSeparated && P.sepReal < 0) P.sepReal = P.realT;
        if (P.sepReal >= 0 && P.realT - P.sepReal >= C.separationHoldRealSec) {
          P.phase = 'INTERCEPT_CRUISE_WARP';
          P.phaseReal = 0;
        }
        if (!th.alive) P.phase = 'INTERCEPT_SLOWMO_FINALE';
      } else if (P.phase === 'INTERCEPT_CRUISE_WARP') {
        // Обычный кадр полёта БЧ (сзади-сбоку) на ровном темпе ~cruiseRealSec; без переезда на глазах: в момент,
        // когда ракеты подходят к краям смотровой точки, кадр склейкой переключается в неё (как в обычном перехвате)
        if (P.cruiseWarp === undefined && C.cruiseWarpFixed) P.cruiseWarp = C.cruiseWarpFixed;
        if (P.cruiseWarp === undefined && Number.isFinite(remainIc)) {
          P.cruiseWarp = Math.max(1, Math.min(C.warpIntercept, remainIc / C.cruiseRealSec));
        }
        warp = P.cruiseWarp || C.warpIntercept;
        const meet = P.meet || (P.meet = new THREE.Vector3());
        if (ic && th.currentPos && !P.meetFrozen) {
          const vT = Math.max(0.1, th.currentSpeedKmS || 0);
          const vI = Math.max(0.1, ic.currentSpeedKmS || 0);
          meet.copy(ic.pos).sub(th.currentPos).multiplyScalar(vT / (vT + vI)).add(th.currentPos);
        }
        {
          P.joinW = 0;
          aimDist.call(this, kc, C.cruiseDistKm);
          aimYaw.call(this, kc, rearYaw + (C.cruiseYawOff || 0), C.cruisePitch !== undefined ? C.cruisePitch : 0.14);
        }
        if (this.savedCamBeforeSlowMo || !th.alive) {
          P.phase = 'INTERCEPT_SLOWMO_FINALE';
          P.phaseReal = 0;
          // Ракурс замирает ровно в текущем кадре: дальше камера только отъезжает
          if (!this.dragMode) {
            tc.yaw = this.camState.yaw;
            tc.pitch = this.camState.pitch;
            tc.distance = this.camState.distance;
          }
        }
      }
      if (P.phase === 'INTERCEPT_SLOWMO_FINALE') {
        // Камерой и темпом владеют штатный кинокадр и авто-отъезд Типа C; сценарий только ждёт их окончания
        warp = 1;
        const dollyOn = this._dolly && this._dolly.on;
        // Ролик не тянется по пустому небу: конец через afterHitRealSec после удара
        if (C.afterHitRealSec && !th.alive) {
          if (P.hitAt === undefined) P.hitAt = P.realT;
          if (P.realT - P.hitAt > C.afterHitRealSec) return this.stopPower('done');
        }
        if (!this.savedCamBeforeSlowMo && !dollyOn && P.phaseReal > 0.5) {
          P.phase = 'COMPLETE_HOLD';
          P.phaseReal = 0;
        }
        if (P.phaseReal > 60) return this.stopPower('timeout');
      }
      // «Гадр»: на 93 км отъезд на километры почти не сдвигает Землю — после удара камера ещё и очень мягко обходит облако
      if (C.afterOrbitRadS && !th.alive) {
        P.orbitAge = (P.orbitAge || 0) + rdt;
        if (!this.dragMode) {
          const d = C.afterOrbitRadS * rdt * Math.min(1, P.orbitAge / 1.5);
          if (this.slowMoYaw !== undefined && this.slowMoYaw !== null) this.slowMoYaw += d;
          this.camState.yaw += d;
          this.targetCam.yaw += d;
        }
      }
      // Атмосферный перехват: камера стоит до удара, затем очень плавно чуть отходит (телевик с земли)
      if (C.afterPullUnits && !th.alive) {
        if (P.pullAt === undefined) { P.pullAt = P.realT; P.pullFrom = this.camState.distance; }
        const u = Math.min(1, (P.realT - P.pullAt) / C.afterPullSec);
        if (!this.dragMode) this.camState.distance = this.targetCam.distance = P.pullFrom + Math.max(0, C.afterPullUnits - P.pullFrom) * u * u * (3 - 2 * u);
      }
      if (P.phase === 'COMPLETE_HOLD') {
        warp = 1;
        if (P.phaseReal > (C.completeHoldRealSec || 0.4)) return this.stopPower('done');
      }
      // Темп: плавно к цели фазы, но никогда выше потолка по остатку до события
      const kw = 1 - Math.exp(-C.warpLambda * rdt);
      // Темп сглаживается по логарифму: 0,5× → 140× без рывка в первые кадры
      let ts = Math.exp(Math.log(Math.max(1e-3, this.timeScale)) + (Math.log(warp) - Math.log(Math.max(1e-3, this.timeScale))) * kw);
      if (Math.abs(ts - warp) < 0.01) ts = warp;
      this.setTimeScale(Math.max(0.05, Math.min(ts, cap)));
    }

    // Темп кинокадра перехвата по скорости сближения; в «Power» сближение до удара быстрее
    _cinEntryScale(closingKmS) {
      const s = Math.max(0.004, Math.min(0.35, 0.03 / (closingKmS * window.KM_TO_UNITS * 2.0)));
      return this.powerRunning ? Math.min(0.9, s * POWER_SEQUENCE_CONFIG.finaleApproachSpeedup) : s;
    }

    // Текущий радиус слоя гало (км) — та же кривая расширения, что в _drawExoHalos
    _exoLayerKm(L, maxKm, life, age) {
      const tn = Math.min(1, age / Math.max(life, 1e-3));
      return L.initialRadiusKm + (maxKm - L.initialRadiusKm) * (1 - Math.pow(1 - tn, L.expandPow));
    }

    // Выход из авто-отъезда: камера остаётся там, где стоит (замедление возвращает её не в старую точку, а сюда)
    _endExoDolly(byUser) {
      if (byUser && this.powerRunning && !this._powerInternal) this.stopPower('user');
      const dl = this._dolly;
      if (!dl || !dl.on) return;
      dl.on = false;
      dl.h = null;
      if (this.savedCamBeforeSlowMo) {
        const s = this.camState;
        this.savedCamBeforeSlowMo = { yaw: s.yaw, pitch: s.pitch, distance: s.distance, targetX: s.targetX, targetY: s.targetY, targetZ: s.targetZ };
        this.slowMoHoldTimer = Math.min(this.slowMoHoldTimer, 1e-4);
      }
    }

    _camLambda() {
      const C = this.camCtl;
      return C.lambdaFast * Math.pow(C.lambdaSlow / C.lambdaFast, Math.max(0, Math.min(1, C.damping)));
    }

    _loadCameraControls() {
      const D = CAMERA_CONTROL_CONFIG;
      const c = { ...D };
      try {
        const s = JSON.parse(localStorage.getItem(D.storageKey) || 'null');
        if (s && typeof s === 'object') this._mergeCameraControls(c, s);
      } catch (_) {}
      return c;
    }

    _mergeCameraControls(c, s) {
      for (const key of ['lookSensitivity', 'moveSensitivity', 'zoomSensitivity']) {
        if (Number.isFinite(+s[key])) c[key] = Math.max(0.2, Math.min(3, +s[key]));
      }
      if (Number.isFinite(+s.damping)) c.damping = Math.max(0, Math.min(1, +s.damping));
      if (typeof s.invertLookX === 'boolean') c.invertLookX = s.invertLookX;
      if (typeof s.invertLookY === 'boolean') c.invertLookY = s.invertLookY;
      if (typeof s.orbitDrag === 'boolean') c.orbitDrag = s.orbitDrag;
    }

    getCameraControls() {
      const c = this.camCtl;
      return { lookSensitivity: c.lookSensitivity, moveSensitivity: c.moveSensitivity, zoomSensitivity: c.zoomSensitivity, damping: c.damping, invertLookX: c.invertLookX, invertLookY: c.invertLookY, orbitDrag: c.orbitDrag };
    }

    setCameraControls(patch) {
      this._mergeCameraControls(this.camCtl, patch || {});
      try {
        localStorage.setItem(CAMERA_CONTROL_CONFIG.storageKey, JSON.stringify(this.getCameraControls()));
      } catch (_) {}
      return this.getCameraControls();
    }

    resetCameraControls() {
      this.camCtl = { ...CAMERA_CONTROL_CONFIG };
      try {
        localStorage.removeItem(CAMERA_CONTROL_CONFIG.storageKey);
      } catch (_) {}
      return this.getCameraControls();
    }

    // Сброс ввода (Alt+Tab, скрытая вкладка): ни клавиши, ни перетаскивание не «залипают»
    _releaseInput() {
      this.keys.clear();
      this.dragMode = null;
      if (this.activePointers) this.activePointers.clear();
      this.pinchLastDist = null;
      this.pinchLastMid = null;
    }

    // s — camState или targetCam: точка взгляда = позиция камеры − направление·дистанция. Смотрим вниз — точка
    // на рельефе (зум и вращение потом идут вокруг неё без скачка), смотрим к горизонту/вверх — дистанция прежняя
    _applyLookAnchor(s) {
      const P = this._lookP;
      const cp = Math.cos(s.pitch);
      const sp = Math.sin(s.pitch);
      const ox = Math.sin(s.yaw) * cp;
      const oz = Math.cos(s.yaw) * cp;
      let d = s.distance;
      if (sp > 0.02) {
        for (let i = 0; i < 4; i++) {
          const gy = this.getTerrainY(P.x - ox * d, P.z - oz * d);
          d = Math.max(0.0012, Math.min(620, (P.y - gy) / sp));
        }
      }
      s.distance = d;
      s.targetX = P.x - ox * d;
      s.targetY = P.y - sp * d;
      s.targetZ = P.z - oz * d;
    }

    _bindEvents() {
      window.addEventListener('resize', () => this._resize());
      this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

      this.activePointers = new Map();
      this.pinchLastDist = null;
      this.pinchLastMid = null;

      this.canvas.addEventListener('pointerdown', (e) => {
        if (this.menuLocked) return;
        this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        this.autoRotate = false;
        this.canvas.setPointerCapture(e.pointerId);
        if (this.callbacks.onAutoRotateChange) {
          this.callbacks.onAutoRotateChange(false);
        }
        if (this.activePointers.size === 2) {
          const pts = Array.from(this.activePointers.values());
          this.pinchLastDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          this.pinchLastMid = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
          this.pinchLastAngle = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
          this.dragMode = 'pinch';
        } else if (this.activePointers.size === 1) {
          this.dragMode = e.button === 2 || e.shiftKey || this._touchPans(e) ? 'pan' : 'orbit';
          this.pointerDownPos = { x: e.clientX, y: e.clientY };
          this.lastMouse = { x: e.clientX, y: e.clientY };
        }
      });

      this.canvas.addEventListener('pointermove', (e) => {
        if (this.activePointers.has(e.pointerId)) {
          this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }
        if (this.activePointers.size === 2 && this.dragMode === 'pinch') {
          this._lookOn = false;
          this._endExoDolly(true);
          const pts = Array.from(this.activePointers.values());
          const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          const mid = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
          if (this.pinchLastDist && dist > 8) {
            const factor = Math.pow(this.pinchLastDist / dist, this.camCtl.zoomSensitivity);
            this.targetCam.distance = Math.max(0.0012, Math.min(620, this.targetCam.distance * factor));
            if (!this.focusedThreatId && factor < 1) {
              this.targetCam.targetY *= 0.9;
              if (this.targetCam.targetY < 0.005) this.targetCam.targetY = 0;
            }
          }
          if (this.touchUi && this.touchMode === 'pan' && this.pinchLastMid) {
            // Как в картах Android: поворот двумя пальцами вращает, сдвиг двух пальцев вверх/вниз наклоняет
            const ang = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
            let dA = ang - (Number.isFinite(this.pinchLastAngle) ? this.pinchLastAngle : ang);
            if (dA > Math.PI) dA -= Math.PI * 2;
            if (dA < -Math.PI) dA += Math.PI * 2;
            this.targetCam.yaw += dA;
            this.targetCam.pitch = Math.max(-1.42, Math.min(1.54, this.targetCam.pitch + (mid.y - this.pinchLastMid.y) * 0.0062));
            this.pinchLastAngle = ang;
          } else if (this.pinchLastMid) {
            const dx = mid.x - this.pinchLastMid.x;
            const dy = mid.y - this.pinchLastMid.y;
            this.unfollowThreat();
            const panSpeed = this._camAltRef() * this.camCtl.panPerPxPerAlt * this.camCtl.moveSensitivity;
            const cy = Math.cos(this.camState.yaw);
            const sy = Math.sin(this.camState.yaw);
            this.targetCam.targetX -= (dx * cy + dy * sy) * panSpeed;
            this.targetCam.targetZ -= (-dx * sy + dy * cy) * panSpeed;
            this.targetCam.targetX = Math.max(-420, Math.min(480, this.targetCam.targetX));
            this.targetCam.targetZ = Math.max(-360, Math.min(380, this.targetCam.targetZ));
          }
          this.pinchLastDist = dist;
          this.pinchLastMid = mid;
          return;
        }
        if (!this.dragMode || this.dragMode === 'pinch') return;
        // Кнопку отпустили за окном и событие потерялось: без этого камера крутилась бы сама за курсором
        if (e.pointerType === 'mouse' && e.buttons === 0) {
          handlePointerEnd(e);
          return;
        }
        const dx = e.clientX - this.lastMouse.x;
        const dy = e.clientY - this.lastMouse.y;
        this.lastMouse = { x: e.clientX, y: e.clientY };

        // ЛКМ во время «Power» (кроме авто-отъезда Типа C, где она только снимает автонаведение) — рука главнее сценария
        if (this.powerRunning && this.dragMode === 'orbit' && !(this._dolly && this._dolly.on)) this.stopPower('user');
        if (this.dragMode === 'orbit' && this._canLookInPlace() && !this.camCtl.orbitDrag) {
          this._lookDrag(dx, dy);
        } else if (this.dragMode === 'orbit') {
          this._lookOn = false;
          this.targetCam.yaw -= dx * 0.0065;
          // Свободный наклон камеры: от -1.42 рад (взгляд почти вертикально вверх в небо!) до +1.54 рад (сверху вниз)
          this.targetCam.pitch = Math.max(
            -1.42,
            Math.min(1.54, this.targetCam.pitch - dy * 0.0058)
          );
        } else if (this.dragMode === 'pan') {
          this._lookOn = false;
          this._endExoDolly(true);
          this.unfollowThreat();
          // На телефоне карта идёт ровно за пальцем: мировых единиц на CSS-пиксель при угле обзора 48°
          const slow = this.keys.has('AltLeft') || this.keys.has('AltRight') ? this.camCtl.slowMultiplier : 1;
          const panSpeed = this.touchUi
            ? ((this.targetCam.distance * 0.89) / Math.max(1, this.canvas.clientHeight)) * this.camCtl.moveSensitivity
            : this._camAltRef() * this.camCtl.panPerPxPerAlt * this.camCtl.moveSensitivity * slow;
          const pdy = this.touchUi ? dy / Math.max(0.4, Math.abs(Math.sin(this.camState.pitch))) : dy;
          const cy = Math.cos(this.camState.yaw);
          const sy = Math.sin(this.camState.yaw);
          this.targetCam.targetX -= (dx * cy + pdy * sy) * panSpeed;
          this.targetCam.targetZ -= (-dx * sy + pdy * cy) * panSpeed;
          this.targetCam.targetX = Math.max(-420, Math.min(480, this.targetCam.targetX));
          this.targetCam.targetZ = Math.max(-360, Math.min(380, this.targetCam.targetZ));
        }
      });

      const handlePointerEnd = (e) => {
        const wasSingle = this.activePointers.size === 1 && this.dragMode !== 'pinch';
        this.activePointers.delete(e.pointerId);
        if (wasSingle) {
          const moved = this.pointerDownPos
            ? Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y)
            : 99;
          // Если включён режим размещения новой батареи ПВО, пусковой угрозы или цели для пусковой:
          if (moved < 10 && this.placementMode && (e.button === 0 || e.pointerType === 'touch')) {
            const hit = this._pickGroundPoint(e.clientX, e.clientY);
            if (hit) {
              const { lat, lon } = window.xzToLatLon(hit.x, hit.z);
              if (this.placementMode.category === 'defense') {
                this.addDefenseSystem(this.placementMode.typeId, lat, lon);
                this.cancelPlacementMode();
              } else if (this.placementMode.category === 'threat') {
                const key = this.placementMode.presetKey;
                const newLauncher = this.addLauncherAt(key, lat, lon);
                // Переходим к Шагу 2/2: выбор цели строго внутри круга реальной дальности этой ПУ!
                if (newLauncher) {
                  this.startThreatTargetMode(key, newLauncher);
                } else {
                  this.cancelPlacementMode();
                }
              } else if (this.placementMode.category === 'defense-move') {
                this.moveDefenseSystemTo(this.placementMode.systemId, lat, lon);
              } else if (this.placementMode.category === 'threat-move') {
                this.moveLauncherTo(this.placementMode.launcherId, lat, lon);
              } else if (this.placementMode.category === 'threat-target') {
                const { launcher, presetKey, maxRangeKm, minRangeKm } = this.placementMode;
                const distKm = Math.hypot(hit.x - launcher.basePos.x, hit.z - launcher.basePos.z) / window.KM_TO_UNITS;
                const preset = window.THREAT_PRESETS && window.THREAT_PRESETS[presetKey];
                if (distKm > maxRangeKm) {
                  const err = `Вне дальности: ${Math.round(distKm)} км > макс. ${maxRangeKm} км для «${preset ? preset.label : presetKey}»! Выберите цель внутри круга.`;
                  this.placementMode.errorMsg = err;
                  this._log('⚠ ВНЕ ДАЛЬНОСТИ ПУ', err, '#ef4444');
                  if (this.callbacks.onPlacementChange) {
                    this.callbacks.onPlacementChange({ ...this.placementMode });
                  }
                } else if (distKm < minRangeKm) {
                  const err = `Слишком близко: ${distKm.toFixed(1)} км < мин. ${minRangeKm} км! Выберите цель дальше.`;
                  this.placementMode.errorMsg = err;
                  this._log('⚠ СЛИШКОМ БЛИЗКО', err, '#f59e0b');
                  if (this.callbacks.onPlacementChange) {
                    this.callbacks.onPlacementChange({ ...this.placementMode });
                  }
                } else {
                  this._aimLauncherAt(launcher, lat, lon);
                  this._log(
                    `🎯 ЦЕЛЬ НАЗНАЧЕНА [${preset ? preset.label : presetKey}]`,
                    `Район цели: ${launcher.targetName} (${Math.round(distKm)} км)`,
                    preset ? preset.color : '#38bdf8'
                  );
                  this._clearRangeRingPreview();
                  this.placementMode = null;
                  if (this.callbacks.onPlacementChange) {
                    this.callbacks.onPlacementChange(null);
                  }
                }
              }
            }
          } else if (moved < 10 && (e.button === 0 || e.pointerType === 'touch') && (this.threats.length > 0 || this.interceptors.length > 0 || this.spentStages.boosters.length > 0)) {
            // Короткий клик/тап по карте — проверяем попадание в летящую цель или перехватчик для слежения
            this._tryPickThreat(e.clientX, e.clientY);
          }
        }
        if (this.activePointers.size < 2) {
          this.pinchLastDist = null;
          this.pinchLastMid = null;
        }
        if (this.activePointers.size === 0) {
          this.dragMode = null;
        } else if (this.activePointers.size === 1) {
          const [pt] = Array.from(this.activePointers.values());
          this.lastMouse = { x: pt.x, y: pt.y };
          this.dragMode = this._touchPans(e) ? 'pan' : 'orbit';
        }
        try {
          this.canvas.releasePointerCapture(e.pointerId);
        } catch (_) {}
      };
      this.canvas.addEventListener('pointerup', handlePointerEnd);
      this.canvas.addEventListener('pointercancel', handlePointerEnd);

      this.canvas.addEventListener(
        'wheel',
        (e) => {
          if (this.menuLocked) return;
          e.preventDefault();
          this._endExoDolly(true);
          if (this.savedCamBeforeSlowMo && !this.powerRunning && !this.trailerRunning) this.slowMoUserAim = true; // колесо в замедлении — дистанцией ведает пользователь
          // deltaMode: 0 — пиксели, 1 — строки (~16 px), 2 — страницы; тачпад даёт мелкие шаги, мышь — ~100 px
          const C = this.camCtl;
          const px = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.canvas.clientHeight : 1);
          const mod = e.shiftKey ? C.shiftMultiplier : e.altKey ? C.slowMultiplier : 1;
          const factor = Math.exp(Math.max(-300, Math.min(300, px)) * C.wheelZoomPerPx * C.zoomSensitivity * mod);
          // Во время полёта клавишами или осмотра ЛКМ колесо не выключает их: камера сама летит вдоль взгляда
          // к точке, на которую смотрит (или от неё), а движение и поворот продолжаются
          // Взгляд выше горизонта: точка взгляда висит в небе, и обычный зум к ней ронял бы камеру к земле.
          // Поэтому камера с этого же места летит вдоль взгляда (или от него)
          const skyward = this.camState.pitch < -0.02 && this._canLookInPlace() && !this.autoRotate && !this.menuIdleOrbit;
          if (skyward && !this._lookOn) this._startLook();
          if (this._lookOn && this._canLookInPlace() && (skyward || (this._keyDes && this._keyDes.on) || this.dragMode === 'orbit')) {
            const d0 = this.targetCam.distance;
            const d1 = Math.max(0.0012, Math.min(620, d0 * factor));
            this._wheelPend = (this._wheelPend || 0) + (d0 - d1);
            this.targetCam.distance = d1;
            this.camState.distance = d1;
            return;
          }
          this._lookOn = false; // зум — от текущей точки взгляда (она уже согласована с позицией камеры)
          // От 0.0012 единиц (вплотную к реальным 3–16 м ракетам и дулам ПВО) до 620 (весь Ближний Восток без краёв карты)
          this.targetCam.distance = Math.max(0.0012, Math.min(620, this.targetCam.distance * factor));
          // В обычном режиме при приближении плавно опускаем фокус к земле, чтобы не зависать высоко в небе
          if (!this.focusedThreatId && e.deltaY < 0) {
            this.targetCam.targetY *= Math.pow(0.82, Math.min(3, -Math.log(factor) / 0.12));
            if (this.targetCam.targetY < 0.005) this.targetCam.targetY = 0;
          }
        },
        { passive: false }
      );

      this.canvas.addEventListener('dblclick', () => {
        if (this.menuLocked) return;
        if (this.touchUi) {
          // Двойной тап приближает, как в любых картах на телефоне
          if (!this.placementMode) this.targetCam.distance = Math.max(0.0012, this.targetCam.distance * 0.5);
          return;
        }
        this.setCameraPreset('israel');
      });

      // Управление с клавиатуры (e.code работает и на русской, и на английской раскладке)
      window.addEventListener('keydown', (e) => {
        const tg = e.target;
        // только поля, куда печатают: фокус на галочке, ползунке или кнопке не должен отключать Q/E и WASD
        const typing = tg && (tg.tagName === 'TEXTAREA' || tg.isContentEditable || (tg.tagName === 'INPUT' && !/^(checkbox|radio|range|button|submit)$/i.test(tg.type)));
        if (typing) return;
        if (tg && (tg.tagName === 'SELECT' || tg.tagName === 'INPUT') && (e.code.startsWith('Arrow') || tg.tagName === 'SELECT')) return;
        // Системные сочетания браузера (Ctrl/⌘ + …) камера не перехватывает
        if (e.ctrlKey || e.metaKey) return;
        // Alt — медленный точный режим; гасим только одиночный Alt, чтобы он не уводил фокус в меню браузера
        if (e.code === 'AltLeft' || e.code === 'AltRight') e.preventDefault();
        if (e.code === 'Escape' && this.placementMode) {
          this.cancelPlacementMode();
          return;
        }
        if (e.code === 'Space') return; // пробел — только пауза (app.js), камеру и слежение не трогает
        this.keys.add(e.code);
      });
      window.addEventListener('keyup', (e) => {
        this.keys.delete(e.code);
      });
      window.addEventListener('blur', () => this._releaseInput());
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          this._releaseInput();
          // Кадры в скрытой вкладке не идут, поэтому и звук встаёт на паузу, иначе рёв двигателя тянулся бы без конца
          if (this.audioCtx && this.audioCtx.state === 'running') this.audioCtx.suspend().catch(() => {});
        } else this._wakeAudio();
      });
      const wake = () => {
        this._wakeAudio();
        // атмосфера играет сама, поэтому звук создаётся при первом же действии пользователя
        if (!this.ambient && window.AmbientSettings && window.AmbientSettings.on) this._ensureRocketAudio();
      };
      ['pointerdown', 'touchstart', 'keydown'].forEach((type) => window.addEventListener(type, wake, { capture: true, passive: true }));
    }

    _resize() {
      const rect = this.canvas.parentElement.getBoundingClientRect();
      this.renderer.setSize(rect.width, rect.height, false);
      this._viewH = this.canvas.clientHeight; // читать размер у страницы каждый кадр дорого
      BORDER_PX.value.set(2 / rect.width, 2 / rect.height).multiplyScalar(this.touchUi ? 0.8 : 1);
      this.camera.aspect = rect.width / Math.max(1, rect.height);
      this.camera.updateProjectionMatrix();
    }

    setCameraPreset(preset) {
      this._lookOn = false;
      this._endExoDolly(true);
      this.unfollowThreat();
      if (preset === 'batteries') {
        // Крупный план всех 4 реальных 3D-установок ПВО и РЛС в центре Тель-Авива (масштаб 1:10)
        this.targetCam = { yaw: 0.12, pitch: 0.34, distance: 0.036, targetX: 0, targetY: 0.0028, targetZ: 0 };
      } else if (preset === 'israel') {
        const ta = window.latLonToXZ(31.85, 34.95);
        this.targetCam = { yaw: 0.02, pitch: 0.68, distance: 78, targetX: ta.x, targetY: 0, targetZ: ta.z };
      } else if (preset === 'space') {
        // Космос: зона экзоатмосферного перехвата (высота 0–250 км, восточные подступы)
        const exo = window.latLonToXZ(32.1, 36.9);
        this.targetCam = { yaw: 0.12, pitch: 0.24, distance: 215, targetX: exo.x, targetY: 28, targetZ: exo.z };
      } else if (preset === 'north') {
        // Крупный план Северного фронта (окно ~80×30 км над Галилеей и Хайфой — удобно для наблюдения за фильтрацией РСЗО!)
        const northPt = window.latLonToXZ(32.94, 35.16);
        this.targetCam = { yaw: 0.14, pitch: 0.44, distance: 34, targetX: northPt.x, targetY: 2.5, targetZ: northPt.z };
      } else if (preset === 'chase') {
        // Chase Cam: привязка к ближайшему активному перехватчику (или угрозе, если перехватчиков пока нет)
        const ic = this.interceptors.find((i) => i.alive);
        const th = this.threats.find((t) => t.alive);
        if (ic) this.followThreat(ic.id);
        else if (th) this.followThreat(th.id);
      } else if (preset === 'iso') {
        this.targetCam = { yaw: 0.06, pitch: 0.56, distance: 280, targetX: 0, targetY: 0, targetZ: -8 };
      } else if (preset === 'top') {
        this.targetCam = { yaw: 0, pitch: 1.52, distance: 310, targetX: 0, targetY: 0, targetZ: -6 };
      } else if (preset === 'side') {
        this.targetCam = { yaw: 0.02, pitch: 0.12, distance: 340, targetX: 0, targetY: 36, targetZ: -6 };
      } else if (preset === 'region') {
        this.targetCam = { yaw: -0.15, pitch: 0.62, distance: 1250, targetX: 60, targetY: 35, targetZ: -15 };
      }
    }

    setLayerVisible(id, visible) {
      this.visibleLayers[id] = visible;
      this._updateDomeHighlight();
    }

    selectSystem(id) {
      this.selectedSystemId = id;
      this._updateDomeHighlight();
    }

    focusOnDefenseSystem(sysId) {
      const sys = this.systems.find((s) => s.id === sysId);
      if (!sys) return;
      this.unfollowThreat();
      this.selectSystem(sys.id);
      const cx = sys.launcherPos ? sys.launcherPos.x : sys.centerXZ ? sys.centerXZ.x : 0;
      const cz = sys.launcherPos ? sys.launcherPos.z : sys.centerXZ ? sys.centerXZ.z : 0;
      const groundY = this.getTerrainY(cx, cz);
      this.targetCam = {
        yaw: 0.25,
        pitch: 0.36,
        distance: sys.isCustom ? 0.022 : 0.024,
        targetX: cx,
        targetY: groundY + 0.0022,
        targetZ: cz
      };
    }

    focusOnThreatLauncher(id) {
      const found = this._findThreatLauncherById(id);
      if (!found || !found.launcher) return;
      this._focusOnLauncher(found.launcher);
    }

    setAllDefenseSystemsEnabled(enabled) {
      const val = !!enabled;
      this.systems.forEach((sys) => {
        this.visibleLayers[sys.id] = val;
      });
      this._updateDomeHighlight();
      if (this.callbacks.onSystemsChange) {
        this.callbacks.onSystemsChange(this.systems);
      }
    }

    resetStats() {
      this.stats = { launched: 0, interceptorsLaunched: 0, intercepted: 0, missed: 0 };
      if (this.callbacks.onStatsChange) {
        this.callbacks.onStatsChange({ ...this.stats });
      }
    }

    setAutoRotate(val) {
      this.autoRotate = val;
    }

    setShowDomes(val) {
      this.showDomes = val;
      this._updateDomeHighlight();
    }

    setShowTrails(val) {
      this.showTrails = val;
      if (this.trailsGroup) this.trailsGroup.visible = val;
      if (val) {
        this.threats.forEach((t) => {
          if (t.line && t.pts.length >= 2) {
            t.line.geometry.setFromPoints(t.pts);
          }
        });
        this.interceptors.forEach((ic) => {
          if (ic.line && ic.pts.length >= 2) {
            ic.line.geometry.setFromPoints(ic.pts);
          }
        });
      }
    }

    setShowLabels(val) {
      this.showLabels = val;
      this.altitudeLabels.forEach((s) => (s.visible = val));
      if (this.labelGroup5) this.labelGroup5.visible = val && this.dynamicTiles.size === 0;
      if (this.dynamicLabelGroup) this.dynamicLabelGroup.visible = val && this.dynamicTiles.size > 0;
      if (val) {
        this.lastDynamicKey = '';
        if (this.labelGroup5 && this.labelGroup5.children.length === 0) {
          const style = MAP_STYLES[this.mapStyle] || MAP_STYLES.satellite;
          if (style.labelsUrl) {
            for (let tx = 35; tx <= 43; tx++) {
              for (let ty = 22; ty <= 29; ty++) {
                this._addTileMesh(style.labelsUrl(6, tx, ty), 6, tx, ty, -5, true, 0.9, this.labelGroup5, null, 2.8);
              }
            }
          }
        }
        this._updateDynamicTiles(this.camState.distance);
      }
      this._updateDomeHighlight();
    }

    setTimeScale(scale) {
      this.timeScale = scale;
    }

    // Слежение за отработавшей ступенью: угол и приближение остаются как были, кадр плавно переезжает на неё
    followStage(id) {
      const f = this.spentStages.find(id);
      if (!f) return;
      this._startFollowGlide(f.body.pos);
      this.focusedThreatId = id;
      this._stageCam = { id, threatId: f.stage.threatId, pos: f.body.pos.clone(), vel: f.body.vel.clone(), broken: false, hold: 0 };
      this.autoRotate = false;
      this.targetCam.distance = f.stage.free ? 0.0065 : Math.max(0.006, Math.min(this.targetCam.distance, 0.0115));
      this._emitThreats();
    }

    // Клавиша B и кнопка в карточке: ракета ↔ её ступень
    toggleStageFollow() {
      const id = this.focusedThreatId;
      if (!id) return;
      if (this._stageCam && this._stageCam.id === id) {
        const t = this._stageOwner(this._stageCam.threatId);
        if (t) this._returnToWarhead(t);
        return;
      }
      const stageId = this.spentStages.findByThreat(id);
      if (stageId) this.followStage(stageId);
    }

    // Ракета, от которой отделилась ступень: цель или перехватчик ПВО, пока она в полёте
    _stageOwner(id) {
      return this.threats.find((x) => x.id === id && x.alive) || this.interceptors.find((x) => x.id === id && x.alive) || null;
    }

    _returnToWarhead(t) {
      this._startFollowGlide(t.system ? t.pos : t.currentPos || this._threatPosAt(t, Math.min(1, t.t)));
      this.focusedThreatId = t.id;
      this._stageCam = null;
      this.targetCam.distance = t.system ? 0.0065 : 0.0068;
      this._emitThreats();
    }

    // Сдвиг от нового объекта к прежней точке кадра; за время переезда он тает до нуля
    _startFollowGlide(toPos) {
      const c = this.camState;
      this._followGlide = { off: new THREE.Vector3(c.targetX, c.targetY, c.targetZ).sub(toPos), age: 0 };
    }

    // Точка кадра при слежении за ступенью: сама ступень, затем главный обломок, затем возврат к боевой части
    _updateStageCam(dt, simDt) {
      const sc = this._stageCam;
      const f = this.spentStages.find(sc.id);
      if (f) {
        sc.pos.copy(f.body.pos);
        sc.vel.copy(f.body.vel);
        if (f.broken && !sc.broken) {
          sc.broken = true;
          this.targetCam.distance = Math.max(this.targetCam.distance, 0.075); // отъезд, чтобы обломки поместились в кадр
        }
        return sc.pos;
      }
      const landed = this.spentStages.fall.landedAt(sc.id);
      if (landed) { // ступень упала: кадр плавно встаёт на обломок, держится несколько секунд и отпускается
        sc.hold += dt;
        sc.pos.lerp(landed, 1 - Math.exp(-6 * dt));
        if (sc.hold < window.StageFall.CONFIG.camHoldSec) return sc.pos;
        this.unfollowThreat();
        return null;
      }
      if (simDt > 0) {
        sc.hold += Math.max(dt, simDt); // на ускорении не ждём: боевая часть успела бы упасть
        sc.vel.multiplyScalar(Math.exp(-3 * dt));
        sc.pos.addScaledVector(sc.vel, Math.min(simDt, dt));
      }
      if (sc.hold < 1.3) return sc.pos;
      const t = this._stageOwner(sc.threatId);
      if (t) {
        this._returnToWarhead(t);
        return (t.system ? t.pos : t.currentPos) || sc.pos;
      }
      this.unfollowThreat(); // боевой части уже нет: камера остаётся на месте
      return null;
    }

    followThreat(id, smooth = false) {
      this._lookOn = false;
      this._endExoDolly(true);
      if (this.spentStages.find(id)) {
        this.followStage(id);
        return;
      }
      this._stageCam = null;
      this._followGlide = null;
      const t = this.threats.find((item) => item.id === id && item.alive);
      const ic = !t ? this.interceptors.find((item) => item.id === id && item.alive) : null;
      if (!t && !ic) {
        this.unfollowThreat();
        return;
      }
      this.focusedThreatId = id;
      this.autoRotate = false;
      if (t) {
        this.targetCam.distance =
          t.modelType === 'uav' || t.modelType === 'rocket'
            ? 0.0038
            : t.modelType === 'cruise'
              ? 0.0062
              : t.stageSeparated
                ? 0.0068
                : 0.0115;
      } else {
        const icSid = ic.system ? ic.system.typeId || ic.system.id : '';
        const stunnerBurning =
          icSid !== 'davids-sling' ||
          !ic.burnPlan ||
          !ic.burnPlan.pulses ||
          !ic.burnPlan.pulses.length ||
          ic.burnPlan.pulses.some((p) => ic.elapsedSim >= p.from && ic.elapsedSim <= p.to);
        this.targetCam.distance =
          icSid === 'iron-dome'
            ? 0.0038
            : icSid === 'davids-sling'
              ? 0.0052
              : 0.0065;
      }

      let curPos;
      let nxtPos;
      if (t) {
        curPos = this._threatPosAt(t, Math.min(1, t.t));
        nxtPos = this._threatPosAt(t, Math.min(1, t.t + 0.01));
      } else {
        curPos = ic.pos ? ic.pos.clone() : ic.origin.clone();
        nxtPos = curPos.clone().add(ic.velDir || ic.launchDir || new THREE.Vector3(0, 1, 0));
      }
      const desiredYaw = Math.atan2(-(nxtPos.x - curPos.x), -(nxtPos.z - curPos.z)) + 0.55;
      this.targetCam.pitch = 0.14;
      this.targetCam.targetX = curPos.x;
      this.targetCam.targetY = curPos.y;
      this.targetCam.targetZ = curPos.z;
      this.targetCam.yaw = desiredYaw;
      this.camState.pitch = 0.14;
      this.camState.distance = this.targetCam.distance;
      this.camState.yaw = desiredYaw;
      this.camState.targetX = curPos.x;
      this.camState.targetY = curPos.y;
      this.camState.targetZ = curPos.z;
      this._smoothFollowTimer = 0;
      this._updateDynamicTiles(this.camState.distance);
      this._emitThreats();
    }

    _interceptorPosAt(ic, c) {
      return ic.pos ? ic.pos.clone() : ic.origin.clone();
    }

    // Перехват ступени показываем замедленно, только если камера уже следит за ней или за её перехватчиком
    _quietStageHit(ic) {
      return !!ic.threat.isStage && this.focusedThreatId !== ic.threat.id && this.focusedThreatId !== ic.id;
    }

    _tryPickThreat(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      let bestId = null;
      let bestDist = this.touchUi ? 40 : 26; // палец менее точен, чем мышь
      const v = new THREE.Vector3();

      const checkList = [...this.threats, ...this.interceptors, ...this.spentStages.pickables()];
      for (const item of checkList) {
        if (!item.alive || !item.dot) continue;
        v.copy(item.dot.position).project(this.camera);
        if (v.z > 1) continue;
        const sx = rect.left + (v.x * 0.5 + 0.5) * rect.width;
        const sy = rect.top + (-v.y * 0.5 + 0.5) * rect.height;
        // Ступень можно выбрать и со скрытой отметкой, по самому корпусу или его следу, но рядом с боевой целью выбирается цель
        const d = Math.max(0, Math.hypot(sx - clientX, sy - clientY) - (item.bodyPx ? item.bodyPx(rect.height) : 0)) + (item.faint ? 8 : 0);
        if (d < bestDist) {
          bestDist = d;
          bestId = item.id;
        }
      }
      if (bestId) this.followThreat(bestId);
    }

    unfollowThreat() {
      this._stageCam = null;
      this._followGlide = null;
      if (this.focusedThreatId !== null) {
        this.focusedThreatId = null;
        this._emitThreats();
      }
    }

    _formatSpeed(kmS) {
      if (!Number.isFinite(kmS) || kmS <= 0.001) return '0 км/ч';
      const kmh = Math.round(kmS * 3600);
      const mach = kmS / 0.34;
      if (mach >= 0.85) {
        return `${mach.toFixed(1)} Маха (${kmh.toLocaleString('ru-RU')} км/ч)`;
      }
      return `${kmh.toLocaleString('ru-RU')} км/ч`;
    }

    // Реалистичный разгон ракеты до момента выгорания топлива (по мере уменьшения массы ускорение растёт!)
    _accelFactor(elapsedSec, boostSec) {
      if (typeof boostSec === 'object') return this._planAt(boostSec, elapsedSec).v;
      if (boostSec <= 0) return 1;
      const x = Math.max(0, Math.min(1, elapsedSec / boostSec));
      return 0.04 + 0.96 * Math.pow(x, 1.35);
    }

    // Точный интеграл от _accelFactor(t, B) от 0 до t: даёт точное «эффективное время на макс. скорости»
    _effectiveBoostTime(t, B) {
      if (typeof B === 'object') return this._planAt(B, t).s;
      if (B <= 0) return Math.max(0, t);
      const tClamped = Math.max(0, t);
      const fAtB = 0.04 * B + (0.96 * B) / 2.35;
      if (tClamped < B) {
        return 0.04 * tClamped + (0.96 * B * Math.pow(tClamped / B, 2.35)) / 2.35;
      }
      return fAtB + (tClamped - B);
    }

    // Плавная анимация отображаемой скорости только для «Хец-2» и «Хец-3» по ARROW_SPEED_ANIM_CONFIG
    _updateArrowDisplaySpeed(ic, stepDt) {
      if (!ic || !(stepDt > 0)) return;
      const sid = ic.system ? (ic.system.typeId || ic.system.id) : '';
      const cfg = ARROW_SPEED_ANIM_CONFIG[sid];
      if (!cfg) return;
      const atm = ARROW_SPEED_ANIM_CONFIG.atmosphere;
      const vMax = Math.max(0.5, ic.maxSpeedKmS || 2.5);
      const boostSec = Math.max(4.0, ic.boostSec || (sid === 'arrow-3' ? 50 : 35));
      const altKm = Math.max(0, (ic.pos ? ic.pos.y : 0) / window.KM_TO_UNITS);

      if (!Number.isFinite(ic.displaySpeedKmS)) {
        ic.displaySpeedKmS = Math.min(vMax * 0.25, cfg.startSpeedKmS);
      }
      if (!Number.isFinite(ic._dispStage2T)) ic._dispStage2T = -1;
      if (!Number.isFinite(ic._dispBurnoutT)) ic._dispBurnoutT = -1;
      if (!Number.isFinite(ic._dispLastAccel)) ic._dispLastAccel = 0;

      // Определяем, работает ли сейчас двигатель перехватчика
      let motorActive = ic.elapsedSim < boostSec;
      if (sid === 'arrow-2') {
        if (ic.burnout) motorActive = false;
        else if (ic.stage1Sep && ic.ign2 && ic.elapsedSim > Math.max(boostSec, ic.ign2 + 6)) motorActive = false;
      } else if (sid === 'arrow-3') {
        if (ic.stage2Sep) motorActive = false;
      }

      if (ic.stage1Sep && ic._dispStage2T < 0) ic._dispStage2T = ic.elapsedSim;
      if (!motorActive && ic._dispBurnoutT < 0) ic._dispBurnoutT = ic.elapsedSim;

      const sstep = (e0, e1, x) => {
        const u = Math.max(0, Math.min(1, (x - e0) / Math.max(1e-6, e1 - e0)));
        return u * u * (3 - 2 * u);
      };

      const v = ic.displaySpeedKmS;
      const baseAccel = ((vMax - cfg.startSpeedKmS) / boostSec) * (cfg.burnGain || 1);
      const altFrac = 1 - Math.exp(-altKm / Math.max(1, cfg.altGainKm));
      const altMul = cfg.groundAccelMul + (1 - cfg.groundAccelMul) * altFrac;
      const prog = Math.max(0, Math.min(1, ic.elapsedSim / boostSec));
      const massMul = 0.62 + 0.95 * Math.pow(prog, cfg.massProgPower);
      const st2Ramp = ic._dispStage2T >= 0 ? sstep(0, cfg.stage2RampSec, ic.elapsedSim - ic._dispStage2T) : 0;
      const stageMul = 1 + (cfg.stage2AccelBoost - 1) * st2Ramp;

      // Плотность воздуха (ISA) и плавное обнуление сопротивления при выходе в космос
      const rho = atm.rho0 * Math.exp(-altKm / Math.max(1, atm.scaleHeightKm));
      const atmoMask = 1 - sstep(atm.exoAltKm * 0.72, atm.exoAltKm, altKm);
      const climbSin = ic.velDir ? Math.max(0, ic.velDir.y) : 0;

      if (motorActive) {
        // Мягкое приближение к vMax без скачка, но строго > 0 пока двигатель работает
        const headroom = Math.max(0.015, (vMax - v) / vMax);
        const capSoft = Math.min(1, Math.pow(headroom / 0.22, 0.72));
        const targetAccel = Math.max(0.004, baseAccel * altMul * massMul * stageMul * capSoft);
        ic._dispLastAccel = ic._dispLastAccel > 0
          ? ic._dispLastAccel + (targetAccel - ic._dispLastAccel) * Math.min(1, stepDt * 3.5)
          : targetAccel;
        ic.displaySpeedKmS = Math.min(vMax, v + Math.max(0.002, ic._dispLastAccel) * stepDt);
      } else {
        // Плавный спад остаточной тяги за burnoutTailoffSec → плавное торможение в атмосфере / постоянство в космосе
        const sinceBurnout = Math.max(0, ic.elapsedSim - ic._dispBurnoutT);
        const tailU = Math.max(0, 1 - sinceBurnout / Math.max(0.05, cfg.burnoutTailoffSec));
        const tailK = tailU * tailU * (3 - 2 * tailU);
        const residualThrust = ic._dispLastAccel * tailK;
        const dragKmS2 = (rho / (2 * cfg.betaKgM2)) * (v * 1000) * v * atmoMask;
        const gravKmS2 = atm.g0KmS2 * climbSin * cfg.gravCoastMul * (0.15 + 0.85 * atmoMask);
        const coastDecel = (dragKmS2 + gravKmS2) * (1 - tailK);
        const minCoastKmS = vMax * 0.22;
        ic.displaySpeedKmS = Math.max(minCoastKmS, Math.min(vMax, v + (residualThrust - coastDecel) * stepDt));
      }
    }

    // Единый профиль скорости БР (Шахаб-3 / Гадр): используется ОДИНАКОВО в физике, _solveExactIntercept и упреждении → 0 погони сзади!
    _ballisticSpeedMod(threat, tVal, altKmVal) {
      if (!threat || (threat.modelType !== 'ballistic' && threat.modelType !== 'ghadr')) return 1.0;
      const tClamped = Math.min(1, Math.max(0, tVal));
      const apogeeDip = 1.0 - 0.36 * Math.sin(Math.PI * tClamped);
      let dragFactor = 1.0;
      if (tClamped > 0.55 && altKmVal < 48) {
        const depth = Math.max(0, Math.min(1, (48 - altKmVal) / 48));
        dragFactor = 1.0 - 0.38 * Math.pow(depth, 1.35);
      }
      return apogeeDip * dragFactor;
    }

    // «Станнер»: двухфазный двигатель без среднего импульса. Разгон, полёт с торможением о воздух и финальный импульс
    // перед встречей. D — время до встречи, с; vMax — наибольшая скорость, км/с; altKm — высота встречи; climb — синус
    // угла набора. Раньше посередине был третий, средний импульс: он добавлял скорость. Чтобы время подлёта и дальность
    // не изменились, его вклад отдан финальному участку: тот включается раньше ровно настолько, чтобы к моменту D
    // ракета прошла тот же путь, что и с тремя импульсами. Скорость (доля наибольшей) и путь считаются точно
    _makeStunnerPlan(D, vMax, altKm, climb, distKm) {
      const C = STUNNER_MOTOR;
      const end1 = Math.min(C.boostSec, D * 0.45);
      const from3 = D - Math.max(1.5, Math.min(C.terminalSec, D * 0.14));
      // Торможение: воздух на средней высоте полёта (вес на площадь C.beta) и подъём против тяжести. На большую
      // дальность такие ракеты летят дугой через разреженный воздух, поэтому средняя высота растёт с дальностью
      const rho = 1.225 * Math.exp(-Math.max(altKm * 0.6, Math.min(20, distKm * 0.1)) / 7.6);
      const K = Math.max(1e-6, (rho / (2 * C.beta)) * vMax * 1000 + (9.8 * Math.max(0, climb)) / (vMax * 1000));
      return this._stunnerSegs(D, end1, from3, K, null);
    }

    // Участки скорости для расписания импульсов: разгон до end1, финальный импульс с from3 до встречи и, только для
    // сравнения с прежним профилем, средний импульс mid
    _stunnerSegs(D, end1, from3, K, mid) {
      const C = STUNNER_MOTOR;
      const pulses = [{ n: 0, from: 0, to: end1 }];
      if (mid) pulses.push({ n: 1, from: mid.from, to: mid.to });
      pulses.push({ n: 2, from: from3, to: Infinity });
      const segs = [];
      let s = 0;
      let v = 0.04;
      pulses.forEach((p, i) => {
        if (!i) {
          segs.push({ t0: 0, s0: 0, v0: 0.04, v1: C.peak1, len: end1, kind: 0 });
          v = C.peak1;
          s = 0.04 * end1 + ((C.peak1 - 0.04) * end1) / 2.35;
        } else {
          const len = p.n === 2 ? D - from3 : p.to - p.from;
          const v1 = Math.min(1, v + (p.n === 2 ? C.gain3 : C.gain2));
          segs.push({ t0: p.from, s0: s, v0: v, v1, len, kind: 1 });
          s += ((v + v1) / 2) * len;
          v = v1;
        }
        const next = pulses[i + 1];
        if (!next) return;
        const len = next.from - p.to;
        segs.push({ t0: p.to, s0: s, v0: v, K, len, kind: 2 });
        s += Math.log(1 + v * K * len) / K;
        v = v / (1 + v * K * len);
      });
      return { pulses, segs };
    }

    // Скорость v (доля наибольшей) и пройденный путь s (в секундах на наибольшей скорости) в момент t
    _planAt(plan, t) {
      const segs = plan.segs;
      let i = segs.length - 1;
      while (i > 0 && t < segs[i].t0) i--;
      const g = segs[i];
      const d = Math.max(0, t - g.t0);
      if (g.kind === 2) return { v: g.v0 / (1 + g.v0 * g.K * d), s: g.s0 + Math.log(1 + g.v0 * g.K * d) / g.K };
      const u = Math.min(d, g.len);
      const x = u / g.len;
      const over = d - u; // последний импульс держит скорость до самой встречи
      if (g.kind === 0) return { v: g.v0 + (g.v1 - g.v0) * Math.pow(x, 1.35), s: g.v0 * u + ((g.v1 - g.v0) * g.len * Math.pow(x, 2.35)) / 2.35 };
      return { v: g.v0 + (g.v1 - g.v0) * x, s: g.s0 + u * (g.v0 + ((g.v1 - g.v0) * x) / 2) + over * g.v1 };
    }

    // Точный расчёт (dt, P_hit) САМОГО РАННЕГО встречного перехвата с учётом реального замедления Шахаб-3/Гадр в апогее и атмосфере!
    _solveExactIntercept(icPos, icElapsed, icBoost, icMaxKmS, threat) {
      // 'stunner' — до пуска: импульсы ещё не назначены и подбираются под каждое пробное время встречи
      const planning = icBoost === 'stunner';
      const planFor = (dt, p) => {
        const alt = p.y / window.KM_TO_UNITS;
        return this._makeStunnerPlan(dt, icMaxKmS, alt, (p.y - icPos.y) / Math.max(1e-6, icPos.distanceTo(p)), icPos.distanceTo(p) / window.KM_TO_UNITS);
      };
      const fIcNow = planning ? 0 : this._effectiveBoostTime(icElapsed, icBoost);
      const covered = (dt, p) => (planning ? this._planAt(planFor(dt, p), dt).s : this._effectiveBoostTime(icElapsed + dt, icBoost) - fIcNow);
      const icMaxUnits = icMaxKmS * window.KM_TO_UNITS;
      const isBallistic = threat.modelType === 'ballistic' || threat.modelType === 'ghadr';
      // Для БР реальное время полёта длиннее примерно на ~42% из-за гравитационного и атмосферного замедления
      const maxDt = Math.max(15, (1 - threat.t) * threat.durationSec * (isBallistic ? 1.55 : 1.05) + threat.boostSec);

      // Шаг 1: численно интегрируем ИСТИННУЮ траекторию угрозы с точным _ballisticSpeedMod (48 шагов) → 100% совпадение с физикой!
      const samples = 48;
      const dtStep = maxDt / samples;
      let simT = threat.t;
      let simEl = threat.elapsedSim;
      let prevDt = 0;
      let prevT = simT;
      let prevEl = simEl;
      let found = false;
      let hitLoDt = 0;
      let hitHiDt = maxDt;
      let hitLoT = simT;
      let hitHiT = Math.min(0.995, simT);
      let curPos = isBallistic ? this._threatPosAt(threat, hitHiT) : null; // дальше это точка прошлого шага, второй раз не считается

      for (let s = 1; s <= samples; s++) {
        const midEl = simEl + dtStep * 0.5;
        const accel = this._accelFactor(midEl, threat.boostSec);
        const mod = isBallistic ? this._ballisticSpeedMod(threat, simT, curPos.y / window.KM_TO_UNITS) : 1.0;
        const nextT = Math.min(0.995, simT + (dtStep / threat.durationSec) * accel * mod);
        const curDt = s * dtStep;
        const pTh = this._threatPosAt(threat, nextT);
        const icDistPossible = covered(curDt, pTh) * icMaxUnits;

        if (icDistPossible >= icPos.distanceTo(pTh)) {
          found = true;
          hitLoDt = prevDt;
          hitHiDt = curDt;
          hitLoT = prevT;
          hitHiT = nextT;
          break;
        }
        prevDt = curDt;
        prevT = nextT;
        prevEl = simEl + dtStep;
        curPos = pTh;
        simT = nextT;
        simEl += dtStep;
        if (simT >= 0.995) {
          hitHiDt = curDt;
          hitHiT = 0.995;
          break;
        }
      }

      // Шаг 2: точное уточнение внутри найденного интервала [hitLoDt, hitHiDt]
      let bestDt = hitHiDt;
      let bestT = hitHiT;
      if (found) {
        let lo = 0;
        let hi = 1;
        for (let i = 0; i < 12; i++) {
          const mid = (lo + hi) * 0.5;
          const mDt = hitLoDt + (hitHiDt - hitLoDt) * mid;
          const mT = hitLoT + (hitHiT - hitLoT) * mid;
          const pTh = this._threatPosAt(threat, mT);
          const icDistPossible = covered(mDt, pTh) * icMaxUnits;
          if (icDistPossible >= icPos.distanceTo(pTh)) hi = mid;
          else lo = mid;
        }
        bestDt = hitLoDt + (hitHiDt - hitLoDt) * hi;
        bestT = hitLoT + (hitHiT - hitLoT) * hi;
      }

      const point = this._threatPosAt(threat, bestT);
      return {
        dt: bestDt,
        hitT: bestT,
        point,
        plan: planning ? planFor(bestDt, point) : null
      };
    }

    _formatCountdown(sec) {
      if (!Number.isFinite(sec) || sec < 0) return '—';
      if (sec < 10) return `${sec.toFixed(1)} с`;
      const total = Math.ceil(sec);
      const m = Math.floor(total / 60);
      const s = total % 60;
      return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }

    _formatDistance(km) {
      if (!Number.isFinite(km) || km < 0) return '—';
      if (km < 1) return `${Math.max(1, Math.round(km * 1000))} м`;
      if (km < 20) return `${km.toFixed(2)} км`;
      return `${km.toFixed(1)} км`;
    }

    _estimateTimeToGround(threat) {
      if (!threat || !threat.alive) return null;
      const needEff = Math.max(0, (1 - threat.t) * threat.durationSec);
      if (needEff <= 0) return 0;
      const elapsed = threat.elapsedSim || 0;
      const boost = threat.boostSec || 0;
      if (boost <= 0 || elapsed >= boost) return needEff;
      const fNow = this._effectiveBoostTime(elapsed, boost);
      let lo = 0;
      let hi = needEff + boost;
      for (let i = 0; i < 14; i++) {
        const mid = (lo + hi) * 0.5;
        if (this._effectiveBoostTime(elapsed + mid, boost) - fNow >= needEff) hi = mid;
        else lo = mid;
      }
      return hi;
    }

    // Прогноз для карточки установки: цель проигрывается вперёд той же физикой и теми же правилами пуска, что и в бою.
    // Секунды симуляции: impactSec — до падения, launchSec — до пуска перехватчика, hitSec — до перехвата (null — пуска не будет)
    predictEngagement(threat) {
      const sys = threat.assignedSystem;
      const rule = threat.assignedRule;
      const U = window.KM_TO_UNITS;
      const canFire = sys && rule && !threat.interceptorLaunched && !threat.noReengage && !threat.ironDomeMissed;
      const heavy = threat.modelType === 'ballistic' || threat.modelType === 'ghadr';
      const sepAltKm = Math.min(80, Math.max(15, ((threat.peakY || 0) / U) * 0.92));
      const near = this.camState.distance < 0.25 && Math.hypot(this.camState.targetX, this.camState.targetZ) < 0.25;
      const minT = near ? 0.002 : 0.04;
      const sid = sys && (sys.typeId || sys.id);
      const freeRange = !rule || rule.terminalOnly || sid === 'arrow-3' || sid === 'arrow-2' || threat.modelType === 'rocket';
      const bat = sys && (sys.launcherPos || sys.centerXZ);
      const ghost = Object.create(threat); // настоящая цель не меняется
      const ready = (t, el) => {
        if (t < minT) return null;
        ghost.t = t;
        ghost.elapsedSim = el;
        ghost.currentPos = this._threatPosAt(threat, t);
        // крылатую ракету и БПЛА дальние батареи ждут до своей дальности
        if (!freeRange && Math.hypot(ghost.currentPos.x - bat.x, ghost.currentPos.z - bat.z) / U > rule.maxRangeKm * 1.12) return null;
        ghost.stageSeparated = threat.stageSeparated || (heavy && (t >= 0.45 || ghost.currentPos.y / U >= sepAltKm));
        const ev = this._evaluateBatteryForThreat(ghost, sys, rule, true);
        return ev && ev.readyToFire && ev.solved ? ev : null;
      };
      // высота встречи у каждого РСЗО своя: выбираем её здесь так же, как в расчёте пуска, чтобы прогноз не прыгал
      if (threat.interceptAltJitterKm === undefined) threat.interceptAltJitterKm = (Math.random() - 0.5) * 1.8;

      const h = Math.max(0.05, ((1 - threat.t) * threat.durationSec) / 320);
      const EVERY = 8;
      let t = threat.t;
      let el = threat.elapsedSim;
      let sec = 0;
      let prev = { t, el, sec };
      let launch = null;
      for (let i = 0; t < 1 && i < 4000; i++) {
        if (canFire && !launch && i % EVERY === 0) {
          const ev = ready(t, el);
          if (ev) {
            launch = { sec, dt: ev.solved.dt };
            for (let k = 0, lo = 0, hi = 1; i > 0 && k < 7; k++) {
              const m = (lo + hi) / 2;
              const e = ready(prev.t + (t - prev.t) * m, prev.el + (el - prev.el) * m);
              if (e) { hi = m; launch = { sec: prev.sec + (sec - prev.sec) * m, dt: e.solved.dt }; } else lo = m;
            }
          }
          prev = { t, el, sec };
        }
        const alt = this._threatPosAt(threat, t).y / U;
        t += (h / threat.durationSec) * this._accelFactor(el, threat.boostSec) * this._ballisticSpeedMod(threat, t, alt);
        el += h;
        sec += h;
      }
      return { impactSec: sec, launchSec: launch ? launch.sec : null, hitSec: launch ? launch.sec + launch.dt : null };
    }

    _estimateTimeToIntercept(ic) {
      if (!ic || !ic.alive || !ic.threat || !ic.threat.alive) return null;
      const thPos = ic.threat.currentPos || this._threatPosAt(ic.threat, Math.min(1, ic.threat.t));
      const distKm = ic.pos.distanceTo(thPos) / window.KM_TO_UNITS;
      if (distKm < 15) {
        const closing = Math.max(0.25, (ic.currentSpeedKmS || ic.maxSpeedKmS) + (ic.threat.currentSpeedKmS || ic.threat.maxSpeedKmS));
        return distKm / closing;
      }
      const solved = this._solveExactIntercept(ic.pos, ic.elapsedSim, ic.burnPlan || ic.boostSec, ic.maxSpeedKmS, ic.threat);
      return solved ? solved.dt : null;
    }

    _emitThreats() {
      this._emittedCount = this.threats.length + this.interceptors.length;
      if (this.callbacks.onThreatsChange) {
        const threatItems = this.threats.map((t) => {
          const activeIc = this.interceptors.find((ic) => ic.threat === t && ic.alive && !(ic.coast > 0));
          const tPos = t.currentPos || this._threatPosAt(t, Math.min(1, t.t));
          let ttiSec = null;
          let pairDistLabel = '—';
          if (activeIc) {
            ttiSec = this._estimateTimeToIntercept(activeIc);
            pairDistLabel = this._formatDistance(tPos.distanceTo(activeIc.pos) / window.KM_TO_UNITS);
          } else if (t.assignedSystem) {
            const remToTrigger = Math.max(0, (t.launchTriggerT || 0.04) - t.t) * t.durationSec;
            const posAtTrigger = this._threatPosAt(t, Math.min(0.99, Math.max(t.t, t.launchTriggerT || 0.04)));
            const launchPos = t.assignedSystem.launcherPos || new THREE.Vector3(0, 0, 0);
            const distKm = posAtTrigger.distanceTo(launchPos) / window.KM_TO_UNITS;
            const estClosing = Math.max(0.3, t.maxSpeedKmS + (t.assignedSystem.speedKmS || 1) * 0.72);
            ttiSec = remToTrigger + distKm / estClosing;
            const distToBatKm = tPos.distanceTo(launchPos) / window.KM_TO_UNITS;
            pairDistLabel = `${this._formatDistance(distToBatKm)} (до ПУ)`;
          }
          const impactTtiSec = this._estimateTimeToGround(t);
          const impactPoint = new THREE.Vector3(t.target.x, 0, t.target.z);
          const impactDistKm = tPos.distanceTo(impactPoint) / window.KM_TO_UNITS;

          return {
            id: t.id,
            kind: 'threat',
            label: t.label,
            speedLabel: this._formatSpeed(t.currentSpeedKmS || 0),
            maxSpeedLabel: t.speedLabel,
            color: t.color,
            focused: t.id === this.focusedThreatId,
            // Кнопка слежения за ступенью: null — ступени нет или она сгорела, 'wait' — ещё не отделилась, 'ready' — можно следить
            stageState:
              t.modelType !== 'ballistic' && t.modelType !== 'ghadr'
                ? null
                : !t.stageSeparated
                  ? 'wait'
                  : this.spentStages.findByThreat(t.id)
                    ? 'ready'
                    : null,
            impactArea: t.impactArea || 'Тель-Авив',
            impactCoords: t.impactCoords || '',
            altitudeKm: Number((Math.max(0, tPos.y / window.KM_TO_UNITS)).toFixed(2)),
            ttiLabel: ttiSec !== null ? this._formatCountdown(ttiSec) : 'Нет перехвата',
            hasIntercept: ttiSec !== null,
            pairDistLabel,
            impactTtiLabel: impactTtiSec !== null ? this._formatCountdown(impactTtiSec) : '—',
            impactDistLabel: this._formatDistance(impactDistKm),
            interceptorActive: !!activeIc,
            interceptorName: activeIc
              ? activeIc.system.name
              : t.assignedSystem
                ? `${t.assignedSystem.name} (подготовка)`
                : 'Нет активного ПВО',
            interceptorSpeed: activeIc
              ? this._formatSpeed(Number.isFinite(activeIc.displaySpeedKmS) ? activeIc.displaySpeedKmS : (activeIc.currentSpeedKmS || 0))
              : t.assignedSystem
                ? '0 км/ч (на пусковой)'
                : '—',
            interceptorAltKm: activeIc
              ? Number((Math.max(0, activeIc.pos ? activeIc.pos.y : 0) / window.KM_TO_UNITS).toFixed(2))
              : 0
          };
        });
        const icItems = this.interceptors.map((ic) => {
          const ttiSec = this._estimateTimeToIntercept(ic);
          const thPos =
            ic.threat && ic.threat.alive
              ? ic.threat.currentPos || this._threatPosAt(ic.threat, Math.min(1, ic.threat.t))
              : null;
          const pairDistLabel =
            thPos && ic.pos ? this._formatDistance(ic.pos.distanceTo(thPos) / window.KM_TO_UNITS) : '—';
          return {
            id: ic.id,
            kind: 'interceptor',
            label: `🚀 ${ic.system.name}`,
            missileName: ic.system.interceptor,
            speedLabel: this._formatSpeed(Number.isFinite(ic.displaySpeedKmS) ? ic.displaySpeedKmS : (ic.currentSpeedKmS || 0)),
            maxSpeedLabel: ic.system.speed,
            altitudeKm: Number((Math.max(0, (ic.pos ? ic.pos.y : 0) / window.KM_TO_UNITS)).toFixed(2)),
            ttiLabel: ttiSec !== null ? this._formatCountdown(ttiSec) : '—',
            pairDistLabel,
            color: ic.system.color,
            focused: ic.id === this.focusedThreatId,
            stageState: !this._simFxOn() || !ic.mesh.userData || !(ic.mesh.userData.arrow2Stages || ic.mesh.userData.arrow3Stages || (ic.mesh.userData.stunnerStages && ic.burnPlan)) ? null : this.spentStages.findByThreat(ic.id) ? 'ready' : !ic.stage1Sep ? 'wait' : null,
            targetLabel: ic.threat ? ic.threat.label : '—',
            targetSpeed: ic.threat ? this._formatSpeed(ic.threat.currentSpeedKmS || 0) : '—',
            interceptAltKm: Math.max(1, Math.round(ic.targetPos.y / window.KM_TO_UNITS)),
            impactArea: ic.threat ? ic.threat.impactArea : 'Тель-Авив'
          };
        });
        // Ступени — отдельный вид строк: в счётчик целей они не входят
        // Ступеней ПВО в залпе десятки: в списке выбранная и шесть последних
        const stageList = this.trailerRunning ? [] : this.spentStages.list();
        const freshPvo = new Set(stageList.filter((q) => q.stage.free).slice(-6));
        const stageItems = stageList.filter((q) => !q.stage.free || q.stage.id === this.focusedThreatId || freshPvo.has(q)).map(({ stage, body, broken }) => ({
              id: stage.id,
              kind: 'stage',
              label: stage.label,
              color: stage.color,
              focused: stage.id === this.focusedThreatId,
              speedLabel: this._formatSpeed(body.vel.length() / window.KM_TO_UNITS),
              altitudeKm: Number((Math.max(0, body.pos.y) / window.KM_TO_UNITS).toFixed(2)),
              heatPct: Math.round((broken ? body.glow || 0 : body.heat) * 100),
              stateLabel: body.fall ? this.spentStages.fall.stateLabel(body) : broken ? 'Обломки догорают' : body.heat > 0.06 ? 'Раскаляется' : body.vel.y < 0 ? 'Падает' : 'Летит по инерции',
              pvo: !!stage.free,
              hasWarhead: !!this._stageOwner(stage.threatId)
            }));
        this.callbacks.onThreatsChange([...threatItems, ...icItems, ...stageItems]);
      }
    }

    // Детализированные 3D-модели угроз и перехватчиков (смотрят вдоль оси +Z)
    // Модели «Хец-2» и «Хец-3» собираются из сотен деталей: сборка на каждый пуск давала рывок в бою. Собираем один раз,
    // дальше каждая ракета получает копию: форма деталей общая, материалы и ступени у каждой свои
    _createVehicleMesh(modelType, colorHex) {
      if (modelType !== 'arrow2' && modelType !== 'arrow3') return this._buildVehicleMesh(modelType, colorHex);
      const all = this._vehicleTemplates || (this._vehicleTemplates = {}), key = modelType + colorHex;
      return this._cloneVehicle(all[key] || (all[key] = this._buildVehicleMesh(modelType, colorHex)));
    }

    _cloneVehicle(src) {
      const objs = new Map(), mats = new Map();
      const mat = (m) => { if (!mats.has(m)) mats.set(m, m.clone()); return mats.get(m); };
      const copy = (o) => {
        const data = o.userData;
        o.userData = {}; // Object3D.copy прогоняет userData через JSON, а в нём ссылки на ступени
        const n = o.clone(false);
        o.userData = data;
        objs.set(o, n);
        if (o.geometry && !o.isSprite) o.geometry.dispose = () => {}; // форма общая: конец одного полёта не выгружает её у остальных
        if (o.material) n.material = Array.isArray(o.material) ? o.material.map(mat) : mat(o.material);
        for (const c of o.children) n.add(copy(c));
        return n;
      };
      const link = (v) => {
        if (!v || typeof v !== 'object') return v;
        if (objs.has(v)) return objs.get(v);
        if (mats.has(v)) return mats.get(v);
        if (Array.isArray(v)) return v.map(link);
        if (Object.getPrototypeOf(v) === Object.prototype) return Object.fromEntries(Object.entries(v).map(([k, q]) => [k, link(q)]));
        return typeof v.clone === 'function' && !v.isTexture && !v.isBufferGeometry ? v.clone() : v;
      };
      const out = copy(src);
      objs.forEach((n, o) => { n.userData = link(o.userData); });
      return out;
    }

    _buildVehicleMesh(modelType, colorHex) {
      const group = new THREE.Group();
      const bodyMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.36, metalness: 0.42, transparent: true, opacity: 1 });
      const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e242c, roughness: 0.44, metalness: 0.48, transparent: true, opacity: 1 });
      const accentMat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.38, metalness: 0.25, transparent: true, opacity: 1 });
      const addShockDiamonds = (zStart, stepZ, radius, count, parent = group) => {
        const dMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.86, depthWrite: false });
        for (let i = 0; i < count; i++) {
          const s = 1 - i * 0.22;
          const dm = new THREE.Mesh(new THREE.OctahedronGeometry(radius * s, 0), dMat);
          dm.scale.set(0.75, 0.75, 2.1);
          dm.position.z = zStart - i * stepZ;
          parent.add(dm);
        }
      };

      // Вспомогательная функция для настоящих стреловидных крыльев/стабилизаторов (крестом из 4 штук)
      const addCruciformFins = (rootLen, tipLen, span, sweepBack, thick, zPos, baseR, mat, parent = group) => {
        const shape = new THREE.Shape();
        shape.moveTo(0, 0);
        shape.lineTo(span, -sweepBack);
        shape.lineTo(span, -sweepBack - tipLen);
        shape.lineTo(0, -rootLen);
        shape.closePath();
        const finGeo = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false });
        finGeo.translate(0, 0, -thick * 0.5);
        finGeo.rotateX(Math.PI / 2); // теперь +Y формы -> +Z ракеты, +X -> наружу

        for (let i = 0; i < 4; i++) {
          const holder = new THREE.Group();
          holder.position.z = zPos;
          holder.rotation.z = (i * Math.PI) / 2;
          const fin = new THREE.Mesh(finGeo, mat);
          fin.position.x = baseR * 0.85;
          holder.add(fin);
          parent.add(holder);
        }
      };

      const addNozzle = (rTop, rBot, h, zPos, mat, parent = group) => {
        const noz = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, 14), mat);
        noz.rotation.x = Math.PI / 2;
        noz.position.z = zPos;
        parent.add(noz);
      };

      if (modelType === 'uav') {
        window.FlyerModels.addVehicle(this, group, 'uav');
      } else if (modelType === 'cruise') {
        window.FlyerModels.addVehicle(this, group, 'cruise');
      } else if (modelType === 'tamir') {
        // Ракета «Тамир» (Железный купол) с реальной текстурой авиационного металла, оптическим куполом ГСН и соплом
        const rearMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: this._makeMilitarySurfaceTexture(0x4b5563, 'missile'), metalness: 0.42, roughness: 0.48, transparent: true, opacity: 1 });
        const silverMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: this._makeMilitarySurfaceTexture(0xdbe2ea, 'missile'), metalness: 0.72, roughness: 0.28, transparent: true, opacity: 1 });
        const blackMat = new THREE.MeshStandardMaterial({ color: 0x111827, metalness: 0.30, roughness: 0.42, transparent: true, opacity: 1 });

        const rearGeo = new THREE.CylinderGeometry(0.11, 0.115, 2.0, 16);
        rearGeo.rotateX(Math.PI / 2);
        rearGeo.translate(0, 0, -0.7);
        group.add(new THREE.Mesh(rearGeo, rearMat));

        const frontGeo = new THREE.CylinderGeometry(0.11, 0.11, 1.05, 16);
        frontGeo.rotateX(Math.PI / 2);
        frontGeo.translate(0, 0, 0.82);
        group.add(new THREE.Mesh(frontGeo, silverMat));

        // Стыковочное кольцо и чёрная секция передних рулей (canards)
        const seam = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.05, 16), blackMat);
        seam.rotation.x = Math.PI / 2;
        seam.position.z = 0.3;
        group.add(seam);

        const bandGeo = new THREE.CylinderGeometry(0.114, 0.114, 0.42, 16);
        bandGeo.rotateX(Math.PI / 2);
        bandGeo.translate(0, 0, 1.52);
        group.add(new THREE.Mesh(bandGeo, blackMat));

        // Стреловидные передние рули и хвостовые стабилизаторы + сопло
        addCruciformFins(0.32, 0.12, 0.28, 0.16, 0.024, 1.66, 0.11, rearMat);
        addCruciformFins(0.38, 0.14, 0.32, 0.2, 0.026, -1.36, 0.11, blackMat);
        addNozzle(0.08, 0.11, 0.18, -1.78, blackMat);

        // Оживальный чёрный носовой обтекатель + глянцевый оптический купол ГСН, продольные кабель-каналы и боевая жёлтая полоса
        const noseGeo = new THREE.ConeGeometry(0.11, 0.62, 18);
        noseGeo.rotateX(Math.PI / 2);
        noseGeo.translate(0, 0, 2.04);
        group.add(new THREE.Mesh(noseGeo, blackMat));

        const seekerMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.12, metalness: 0.9, transparent: true, opacity: 0.92 });
        const seeker = new THREE.Mesh(new THREE.SphereGeometry(0.055, 14, 12), seekerMat);
        seeker.position.z = 2.33;
        const warheadBand = new THREE.Mesh(
          new THREE.CylinderGeometry(0.115, 0.115, 0.06, 16),
          new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35, metalness: 0.2, transparent: true, opacity: 1 })
        );
        warheadBand.rotation.x = Math.PI / 2;
        warheadBand.position.z = 1.15;
        group.add(seeker, warheadBand);

        // Реалистичный реактивный факел «Тамир» с ударными ромбами (shock diamonds)
        const outerPlume = new THREE.Mesh(
          new THREE.ConeGeometry(0.24, 3.4, 12),
          new THREE.MeshBasicMaterial({ color: 0xffb74d, transparent: true, opacity: 0.45, depthWrite: false })
        );
        outerPlume.rotation.x = -Math.PI / 2;
        outerPlume.position.set(0, 0, -3.5);
        group.add(outerPlume);

        const corePlume = new THREE.Mesh(
          new THREE.ConeGeometry(0.11, 2.1, 10),
          new THREE.MeshBasicMaterial({ color: 0xfffbeb, transparent: true, opacity: 0.85, depthWrite: false })
        );
        corePlume.rotation.x = -Math.PI / 2;
        corePlume.position.set(0, 0, -2.85);
        group.add(corePlume);
        addShockDiamonds(-2.05, 0.48, 0.08, 3, group);
      } else if (modelType === 'stunner') {
        // Ракета «Станнер» (Праща Давида) с реалистичной текстурой корпуса, белым ускорителем и красной верхней ступенью
        const whiteM = new THREE.MeshStandardMaterial({ color: 0xffffff, map: this._makeMilitarySurfaceTexture(0xf1f5f9, 'missile'), metalness: 0.28, roughness: 0.34, transparent: true, opacity: 1 });
        const redM = new THREE.MeshStandardMaterial({ color: 0xffffff, map: this._makeMilitarySurfaceTexture(0xe11d48, 'missile'), metalness: 0.24, roughness: 0.36, transparent: true, opacity: 1 });
        const blackM = new THREE.MeshStandardMaterial({ color: 0x111827, metalness: 0.35, roughness: 0.4, transparent: true, opacity: 1 });

        // Ускоритель отделяется через несколько секунд после пуска, дальше летит красная верхняя ступень
        const stage1Group = new THREE.Group();
        const stage2Group = new THREE.Group();
        // Белый 1-й ускоритель с тёмной полосой и тёмными стреловидными стабилизаторами
        const booster = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.17, 1.35, 16), whiteM);
        booster.rotation.x = Math.PI / 2;
        booster.position.z = -1.25;
        stage1Group.add(booster);
        const bStripe = new THREE.Mesh(new THREE.CylinderGeometry(0.168, 0.168, 0.14, 16), blackM);
        bStripe.rotation.x = Math.PI / 2;
        bStripe.position.z = -1.15;
        stage1Group.add(bStripe);
        addNozzle(0.11, 0.16, 0.18, -2.0, blackM, stage1Group);

        // Переходное тёмное кольцо между ступенями
        const joint = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.16, 0.22, 16), blackM);
        joint.rotation.x = Math.PI / 2;
        joint.position.z = -0.46;
        stage1Group.add(joint);

        // Длинная тонкая ЯРКО-КРАСНАЯ верхняя ступень (как на фото 1!)
        const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.115, 2.35, 16), redM);
        upper.rotation.x = Math.PI / 2;
        upper.position.z = 0.82;
        stage2Group.add(upper);

        // Чёрное кольцо ближе к носу + острый красный нос
        const noseBand = new THREE.Mesh(new THREE.CylinderGeometry(0.114, 0.114, 0.16, 16), blackM);
        noseBand.rotation.x = Math.PI / 2;
        noseBand.position.z = 1.65;
        stage2Group.add(noseBand);

        // Фирменный двухрежимный дельфиний ЭО/РЛС-нос «Станнера»
        const nose = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.72, 18), redM);
        nose.rotation.x = Math.PI / 2;
        nose.position.z = 2.35;
        const eoWindow = new THREE.Mesh(
          new THREE.SphereGeometry(0.068, 12, 10),
          new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.08, metalness: 0.92, transparent: true, opacity: 0.96 })
        );
        eoWindow.scale.set(0.85, 0.75, 1.5);
        eoWindow.position.set(0, 0.048, 2.38);
        stage2Group.add(nose, eoWindow);

        // Хвостовые тёмные рули и маленькие передние рули
        addCruciformFins(0.46, 0.16, 0.38, 0.22, 0.028, -1.5, 0.16, blackM, stage1Group);
        addCruciformFins(0.22, 0.08, 0.16, 0.1, 0.02, 1.88, 0.11, blackM, stage2Group);

        // Сопло верхней ступени спрятано в переходном кольце, её хвостовые рули раскрываются после отделения
        addNozzle(0.06, 0.1, 0.14, -0.43, blackM, stage2Group);
        const stage2Fins = new THREE.Group();
        addCruciformFins(0.3, 0.12, 0.2, 0.16, 0.022, 0.02, 0.112, blackM, stage2Fins);
        stage2Fins.visible = false;
        const stage1Plume = new THREE.Group();
        const stage2Plume = new THREE.Group();
        const plume = new THREE.Mesh(
          new THREE.ConeGeometry(0.36, 5.2, 12),
          new THREE.MeshBasicMaterial({ color: 0xffc878, transparent: true, opacity: 0.56, depthWrite: false })
        );
        plume.rotation.x = -Math.PI / 2;
        plume.position.z = -4.6;
        const stunCore = new THREE.Mesh(
          new THREE.ConeGeometry(0.16, 3.1, 10),
          new THREE.MeshBasicMaterial({ color: 0xfffef5, transparent: true, opacity: 0.94, depthWrite: false })
        );
        stunCore.rotation.x = -Math.PI / 2;
        stunCore.position.z = -3.6;
        stage1Plume.add(plume, stunCore);
        addShockDiamonds(-2.35, 0.65, 0.11, 3, stage1Plume);
        const s2Outer = new THREE.Mesh(
          new THREE.ConeGeometry(0.25, 4.2, 12),
          new THREE.MeshBasicMaterial({ color: 0xffc878, transparent: true, opacity: 0.56, depthWrite: false })
        );
        s2Outer.rotation.x = -Math.PI / 2;
        s2Outer.position.z = -2.55;
        stage2Plume.add(s2Outer);
        stage2Plume.visible = false;
        stage1Group.add(stage1Plume);
        stage2Group.add(stage2Fins, stage2Plume);
        group.add(stage1Group, stage2Group);
        group.userData.stunnerStages = { stage1Group, stage1Plume, stage2Group, stage2Plume, stage2Fins };
      } else if (modelType === 'arrow2') {
        // Хец-2 (v7): детализированный 2-ступенчатый атмосферный перехватчик по реальным фото ВВС Израиля
        // (1-я ступень с вертикальной надписью «arrow», расширяющейся юбкой, «бутылочным» переходником и 4 чёрными рулями;
        // 2-я ступень более тонкого серо-голубоватого цвета с 2 оранжево-красными крылышками под 45° и компактным конусом с ИК-окном)
        const boosterLiveryM = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: this._makeArrow2BoosterTexture(),
          metalness: 0.16,
          roughness: 0.36,
          transparent: true,
          opacity: 1
        });
        const whiteM = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: this._makeMilitarySurfaceTexture(0xdcdad2, 'missile'),
          metalness: 0.14,
          roughness: 0.40,
          transparent: true,
          opacity: 1
        });
        const s2BlueGreyM = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: this._makeMilitarySurfaceTexture(0xc7cfd6, 'missile'),
          metalness: 0.20,
          roughness: 0.40,
          transparent: true,
          opacity: 1
        });
        const radomeM = whiteM;
        const redFinM = new THREE.MeshStandardMaterial({ color: 0xc43618, metalness: 0.16, roughness: 0.40, transparent: true, opacity: 1 });
        const blackFinM = new THREE.MeshStandardMaterial({ color: 0x101216, metalness: 0.26, roughness: 0.48, transparent: true, opacity: 1 });
        const silverM = new THREE.MeshStandardMaterial({ color: 0xc2c7ce, metalness: 0.76, roughness: 0.28, transparent: true, opacity: 1 });
        const darkMetalM = new THREE.MeshStandardMaterial({ color: 0x252a32, metalness: 0.60, roughness: 0.36, transparent: true, opacity: 1 });
        const carbonInM = new THREE.MeshStandardMaterial({ color: 0x111419, metalness: 0.22, roughness: 0.78, transparent: true, opacity: 1, side: THREE.DoubleSide });
        const irWindowM = new THREE.MeshStandardMaterial({ color: 0x0b1624, emissive: 0x05101c, metalness: 0.85, roughness: 0.08, transparent: true, opacity: 0.98 });

        const a2V3 = (x, y, z) => new THREE.Vector3(x, y, z);
        const a2UP = a2V3(0, 1, 0);
        const a2FWD = a2V3(0, 0, 1);
        const a2At = (ang, r, z) => a2V3(Math.cos(ang) * r, Math.sin(ang) * r, z);
        const makeA2Batch = () => {
          const map = new Map();
          const put = (geo, mat, pos, dir) => {
            const g = geo.index ? geo.toNonIndexed() : geo;
            if (dir) g.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(a2UP, dir)));
            if (pos) g.translate(pos.x, pos.y, pos.z);
            if (!map.has(mat)) map.set(mat, []);
            map.get(mat).push(g);
          };
          const cyl = (rf, rb, h, z, mat, seg = 36) => put(new THREE.CylinderGeometry(rf, rb, h, seg), mat, a2V3(0, 0, z), a2FWD);
          const ring = (r, tube, z, mat, a = 8, b = 40) => put(new THREE.TorusGeometry(r, tube, a, b), mat, a2V3(0, 0, z));
          const rod = (a, b, r, mat, seg = 10) =>
            put(new THREE.CylinderGeometry(r, r, a.distanceTo(b), seg), mat, a.clone().add(b).multiplyScalar(0.5), b.clone().sub(a).normalize());
          const box = (w, h, d, pos, mat, rotZ = 0) => {
            const g = new THREE.BoxGeometry(w, h, d);
            if (rotZ) g.rotateZ(rotZ);
            put(g, mat, pos);
          };
          const flush = (parent) => {
            for (const [mat, list] of map) {
              const geo = new THREE.BufferGeometry();
              for (const name of ['position', 'normal', 'uv']) {
                const size = name === 'uv' ? 2 : 3;
                const total = list.reduce((n, g) => n + g.attributes[name].count, 0);
                const arr = new Float32Array(total * size);
                let o = 0;
                for (const g of list) {
                  arr.set(g.attributes[name].array, o);
                  o += g.attributes[name].array.length;
                }
                geo.setAttribute(name, new THREE.BufferAttribute(arr, size));
              }
              parent.add(new THREE.Mesh(geo, mat));
            }
            map.clear();
          };
          return { put, cyl, ring, rod, box, flush };
        };

        const R1 = 0.260;
        const R2 = 0.128;

        // --- 1-Я СТУПЕНЬ (ускоритель с графикой «arrow», расширяющейся юбкой, «бутылочным» конусом и 4 чёрными крылышками) ---
        const stage1Group = new THREE.Group();
        const b1 = makeA2Batch();
        const skirtPts = [];
        const skirtInPts = [];
        for (let k = 0; k <= 10; k++) {
          const u = k / 10;
          const r = R1 + 0.032 * Math.pow(1 - u, 1.3);
          skirtPts.push(new THREE.Vector2(r, -2.14 + u * 0.28));
          skirtInPts.push(new THREE.Vector2(r - 0.014, -2.14 + u * 0.28));
        }
        b1.put(new THREE.LatheGeometry(skirtPts, 36), whiteM, a2V3(0, 0, 0), a2FWD);
        b1.put(new THREE.LatheGeometry(skirtInPts.reverse(), 32), carbonInM, a2V3(0, 0, 0), a2FWD);
        b1.cyl(R1 - 0.014, R1 - 0.014, 0.02, -1.90, darkMetalM, 32);

        b1.ring(R1 + 0.032, 0.008, -2.14, silverM, 8, 44);
        b1.ring(R1 + 0.002, 0.005, -1.86, silverM, 8, 40);
        for (let i = 0; i < 16; i++) {
          const an = (i / 16) * Math.PI * 2;
          b1.put(new THREE.CylinderGeometry(0.005, 0.005, 0.010, 6), darkMetalM, a2At(an, R1 + 0.024, -2.145), a2FWD);
        }
        for (let i = 0; i < 4; i++) {
          const an = (i / 4) * Math.PI * 2 + Math.PI / 4;
          b1.box(0.020, 0.014, 0.065, a2At(an, R1 + 0.036, -2.09), darkMetalM, an);
        }

        b1.cyl(R1, R1, 1.90, -0.91, boosterLiveryM, 36);

        const taperOuter = [];
        const taperInner = [];
        for (let k = 0; k <= 14; k++) {
          const u = k / 14;
          const s = u * u * (3 - 2 * u);
          const r = R1 + (R2 + 0.002 - R1) * Math.pow(u, 0.88) * 0.65 + (R2 + 0.002 - R1) * s * 0.35;
          taperOuter.push(new THREE.Vector2(r, 0.04 + u * 0.70));
          taperInner.push(new THREE.Vector2(r - 0.012, 0.04 + u * 0.70));
        }
        b1.put(new THREE.LatheGeometry(taperOuter, 36), whiteM, a2V3(0, 0, 0), a2FWD);
        b1.put(new THREE.LatheGeometry(taperInner.reverse(), 32), carbonInM, a2V3(0, 0, 0), a2FWD);
        b1.cyl(R1 - 0.014, R1 - 0.014, 0.02, 0.06, darkMetalM, 32);

        for (const [zPos, rRing, hRing, mat] of [
          [-1.38, R1 + 0.0025, 0.016, silverM],
          [-0.56, R1 + 0.0025, 0.016, silverM],
          [0.04, R1 + 0.0035, 0.022, silverM],
          [0.735, R2 + 0.005, 0.020, silverM]
        ]) {
          b1.cyl(rRing, rRing, hRing, zPos, mat, 36);
        }
        for (let i = 0; i < 4; i++) {
          const an = (i / 4) * Math.PI * 2 + Math.PI / 4;
          b1.box(0.014, 0.036, 0.056, a2At(an, 0.210, 0.36), carbonInM, an);
          b1.box(0.006, 0.044, 0.064, a2At(an, 0.207, 0.36), silverM, an);
        }
        for (const side of [1, -1]) {
          const ang = side > 0 ? Math.PI * 0.25 : Math.PI * 1.25;
          b1.box(0.014, 0.020, 1.84, a2At(ang, R1 + 0.005, -0.90), darkMetalM, ang);
          for (const cz of [-1.72, -1.24, -0.76, -0.28, 0.0]) {
            b1.box(0.019, 0.025, 0.018, a2At(ang, R1 + 0.005, cz), silverM, ang);
          }
        }

        // 4 узких стреловидных чёрных крылышка на плече переходника
        const blkFinShape = new THREE.Shape();
        blkFinShape.moveTo(0, 0.04);
        blkFinShape.lineTo(0.088, -0.17);
        blkFinShape.lineTo(0.078, -0.25);
        blkFinShape.lineTo(0, -0.27);
        blkFinShape.closePath();
        const blkFinGeo = new THREE.ExtrudeGeometry(blkFinShape, {
          depth: 0.012, bevelEnabled: true, bevelThickness: 0.005, bevelSize: 0.005, bevelSegments: 2
        });
        blkFinGeo.translate(0, 0, -0.006);
        blkFinGeo.rotateX(Math.PI / 2);
        for (let i = 0; i < 4; i++) {
          const ang = (i * Math.PI) / 2;
          const g = blkFinGeo.clone();
          g.translate(R2 + 0.022, 0, 0.68);
          g.applyMatrix4(new THREE.Matrix4().makeRotationZ(ang));
          b1.put(g, blackFinM);
        }

        const s1NozOut = [];
        const s1NozIn = [];
        for (let k = 0; k <= 12; k++) {
          const u = k / 12;
          s1NozOut.push(new THREE.Vector2(0.145 + 0.082 * Math.pow(u, 0.72), -1.96 - 0.30 * u));
          s1NozIn.push(new THREE.Vector2(0.128 + 0.086 * Math.pow(u, 0.74), -1.96 - 0.296 * u));
        }
        b1.put(new THREE.LatheGeometry(s1NozOut, 32), darkMetalM, a2V3(0, 0, 0), a2FWD);
        b1.put(new THREE.LatheGeometry(s1NozIn, 28), carbonInM, a2V3(0, 0, 0), a2FWD);
        b1.ring(0.194, 0.007, -2.09, silverM, 8, 36);
        b1.ring(0.218, 0.007, -2.19, silverM, 8, 36);
        b1.ring(0.224, 0.008, -2.26, darkMetalM, 8, 36);
        for (let i = 0; i < 4; i++) {
          const an = (i / 4) * Math.PI * 2 + Math.PI / 4;
          b1.rod(a2At(an, 0.258, -2.04), a2At(an, 0.205, -2.14), 0.008, silverM, 8);
        }
        b1.flush(stage1Group);

        const stage1Plume = new THREE.Group();
        const s1Outer = new THREE.Mesh(
          new THREE.ConeGeometry(0.48, 5.6, 12),
          new THREE.MeshBasicMaterial({ color: 0xffb74d, transparent: true, opacity: 0.65, depthWrite: false })
        );
        s1Outer.rotation.x = -Math.PI / 2;
        s1Outer.position.z = -5.1;
        const s1Inner = new THREE.Mesh(
          new THREE.ConeGeometry(0.22, 3.2, 10),
          new THREE.MeshBasicMaterial({ color: 0xfffbeb, transparent: true, opacity: 0.96, depthWrite: false })
        );
        s1Inner.rotation.x = -Math.PI / 2;
        s1Inner.position.z = -3.85;
        stage1Plume.add(s1Outer, s1Inner);
        stage1Group.add(stage1Plume);

        // --- 2-Я СТУПЕНЬ-«ИГЛА» (компактный серо-голубоватый цилиндр, 2 оранжево-красных крыла под 45°, конус с ИК-окошком) ---
        const stage2Group = new THREE.Group();
        const b2 = makeA2Batch();
        b2.cyl(R2, R2, 1.12, 1.30, s2BlueGreyM, 36);
        b2.cyl(R2 + 0.003, R2 + 0.001, 0.024, 0.752, silverM, 36);
        b2.cyl(R2 - 0.015, R2 - 0.032, 0.042, 0.722, darkMetalM, 32);
        for (const [zPos, rRing, hRing, mat] of [
          [1.12, R2 + 0.002, 0.014, silverM],
          [1.52, R2 + 0.002, 0.014, darkMetalM],
          [1.85, R2 + 0.003, 0.016, silverM]
        ]) {
          b2.cyl(rRing, rRing, hRing, zPos, mat, 36);
        }

        // 2 более толстых оранжево-красных крылышка выше чёрных и смещены на 45°
        const redFinShape = new THREE.Shape();
        redFinShape.moveTo(0, 0.02);
        redFinShape.lineTo(0.095, -0.14);
        redFinShape.lineTo(0.085, -0.21);
        redFinShape.lineTo(0, -0.22);
        redFinShape.closePath();
        const redFinGeo = new THREE.ExtrudeGeometry(redFinShape, {
          depth: 0.028, bevelEnabled: true, bevelThickness: 0.007, bevelSize: 0.005, bevelSegments: 2
        });
        redFinGeo.translate(0, 0, -0.014);
        redFinGeo.rotateX(Math.PI / 2);
        for (let i = 0; i < 2; i++) {
          const ang = Math.PI / 4 + i * Math.PI;
          const g = redFinGeo.clone();
          g.translate(R2 - 0.006, 0, 1.06);
          g.applyMatrix4(new THREE.Matrix4().makeRotationZ(ang));
          b2.put(g, redFinM);
          b2.box(0.020, 0.036, 0.24, a2At(ang, R2 + 0.001, 0.94), darkMetalM, ang);
        }

        for (const side of [1, -1]) {
          const ang = side > 0 ? Math.PI / 4 : Math.PI * 1.25;
          b2.box(0.010, 0.014, 1.02, a2At(ang, R2 + 0.004, 1.28), darkMetalM, ang);
        }
        for (let i = 0; i < 4; i++) {
          const an = (i / 4) * Math.PI * 2 + Math.PI / 4;
          b2.box(0.009, 0.022, 0.034, a2At(an, R2 - 0.001, 1.72), darkMetalM, an);
          b2.put(new THREE.CylinderGeometry(0.0065, 0.0045, 0.014, 10), silverM, a2At(an, R2 + 0.004, 1.72), a2At(an, 1, 0));
        }

        const nosePts = [];
        for (let k = 0; k <= 18; k++) {
          const u = k / 18;
          nosePts.push(new THREE.Vector2(Math.max(0.0005, R2 * Math.pow(1 - u, 0.78)), 1.86 + u * 0.46));
        }
        b2.put(new THREE.LatheGeometry(nosePts.slice(0, 16), 32), radomeM, a2V3(0, 0, 0), a2FWD);
        b2.put(new THREE.LatheGeometry(nosePts.slice(15), 24), silverM, a2V3(0, 0, 0), a2FWD);

        const slopeAng = 0.231;
        const winFrame = new THREE.BoxGeometry(0.012, 0.034, 0.098);
        winFrame.rotateY(slopeAng);
        b2.put(winFrame, darkMetalM, a2V3(-0.089, 0.0, 2.00));
        const winBezel = new THREE.BoxGeometry(0.005, 0.027, 0.086);
        winBezel.rotateY(slopeAng);
        b2.put(winBezel, silverM, a2V3(-0.0955, 0.0, 2.00));
        const winGlass = new THREE.BoxGeometry(0.003, 0.021, 0.074);
        winGlass.rotateY(slopeAng);
        b2.put(winGlass, irWindowM, a2V3(-0.0982, 0.0, 2.00));
        b2.flush(stage2Group);

        const s2NozzleGroup = new THREE.Group();
        s2NozzleGroup.position.set(0, 0, 0.72);
        const bn = makeA2Batch();
        const s2Out = [];
        const s2In = [];
        for (let k = 0; k <= 12; k++) {
          const u = k / 12;
          s2Out.push(new THREE.Vector2(0.056 + 0.058 * Math.pow(u, 0.70), -0.22 * u));
          s2In.push(new THREE.Vector2(0.046 + 0.060 * Math.pow(u, 0.72), -0.216 * u));
        }
        bn.put(new THREE.LatheGeometry(s2Out, 28), darkMetalM, a2V3(0, 0, 0), a2FWD);
        bn.put(new THREE.LatheGeometry(s2In, 24), carbonInM, a2V3(0, 0, 0), a2FWD);
        bn.ring(0.092, 0.0045, -0.09, silverM, 8, 32);
        bn.ring(0.109, 0.0045, -0.17, silverM, 8, 32);
        bn.ring(0.113, 0.0055, -0.218, darkMetalM, 8, 32);
        bn.flush(s2NozzleGroup);

        const stage2Plume = new THREE.Group();
        const s2Outer = new THREE.Mesh(
          new THREE.ConeGeometry(0.24, 3.4, 12),
          new THREE.MeshBasicMaterial({ color: 0xffa726, transparent: true, opacity: 0.72, depthWrite: false })
        );
        s2Outer.rotation.x = -Math.PI / 2;
        s2Outer.position.z = -1.9;
        const s2Inner = new THREE.Mesh(
          new THREE.ConeGeometry(0.11, 1.9, 10),
          new THREE.MeshBasicMaterial({ color: 0xfffef0, transparent: true, opacity: 0.96, depthWrite: false })
        );
        s2Inner.rotation.x = -Math.PI / 2;
        s2Inner.position.z = -1.15;
        stage2Plume.add(s2Outer, s2Inner);
        stage2Plume.visible = false;
        s2NozzleGroup.add(stage2Plume);
        stage2Group.add(s2NozzleGroup);

        group.add(stage1Group, stage2Group);
        group.userData.arrow2Stages = {
          stage1Group,
          stage1Plume,
          stage2Group,
          stage2Plume,
          s2NozzleGroup
        };
      } else if (modelType === 'arrow3') {
        // Хец-3 (v5): реалистичный 3-ступенчатый экзоатмосферный перехватчик по реальным фото пусков ВВС Израиля
        // (единый гладкий тёмно-коричневый композитный корпус, расширяющаяся юбка с УВТ-соплом, полый переходник,
        // удлинённый тёмно-чёрный сбрасываемый обтекатель и существующий Kill Vehicle с отклоняемым соплом)
        const bodyBrownM = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: 0x0a0705,
          map: this._makeSmoothCompositeTexture(0x3b2b1e),
          metalness: 0.14,
          roughness: 0.62,
          transparent: true,
          opacity: 1
        });
        const fairingBlackM = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: 0x060504,
          map: this._makeSmoothCompositeTexture(0x161210),
          metalness: 0.20,
          roughness: 0.48,
          transparent: true,
          opacity: 1
        });
        const ringSeamM = new THREE.MeshStandardMaterial({ color: 0x261c14, metalness: 0.30, roughness: 0.55, transparent: true, opacity: 1 });
        const silverM = new THREE.MeshStandardMaterial({ color: 0xd1d8e0, metalness: 0.78, roughness: 0.26, transparent: true, opacity: 1 });
        const bodySilverM = new THREE.MeshStandardMaterial({ color: 0x8e867c, metalness: 0.70, roughness: 0.36, transparent: true, opacity: 1 });
        const goldM = new THREE.MeshStandardMaterial({ color: 0xc8b27c, metalness: 0.72, roughness: 0.28, transparent: true, opacity: 1 });
        const darkMetalM = new THREE.MeshStandardMaterial({ color: 0x241d17, metalness: 0.45, roughness: 0.48, transparent: true, opacity: 1 });
        const noseTipM = new THREE.MeshStandardMaterial({ color: 0x100c0a, metalness: 0.44, roughness: 0.36, transparent: true, opacity: 1 });
        const carbonInM = new THREE.MeshStandardMaterial({ color: 0x100e0c, metalness: 0.20, roughness: 0.80, transparent: true, opacity: 1, side: THREE.DoubleSide });
        const shellIn = new THREE.MeshStandardMaterial({ color: 0x989288, metalness: 0.14, roughness: 0.74, transparent: true, opacity: 1, side: THREE.DoubleSide });

        const a3V3 = (x, y, z) => new THREE.Vector3(x, y, z);
        const a3UP = a3V3(0, 1, 0);
        const a3FWD = a3V3(0, 0, 1);
        const a3At = (ang, r, z) => a3V3(Math.cos(ang) * r, Math.sin(ang) * r, z);
        const makeA3Batch = () => {
          const map = new Map();
          const put = (geo, mat, pos, dir) => {
            const g = geo.index ? geo.toNonIndexed() : geo;
            if (dir) g.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(a3UP, dir)));
            if (pos) g.translate(pos.x, pos.y, pos.z);
            if (!map.has(mat)) map.set(mat, []);
            map.get(mat).push(g);
          };
          const cyl = (rf, rb, h, z, mat, seg = 32) => put(new THREE.CylinderGeometry(rf, rb, h, seg), mat, a3V3(0, 0, z), a3FWD);
          const ring = (r, tube, z, mat, a = 8, b = 40) => put(new THREE.TorusGeometry(r, tube, a, b), mat, a3V3(0, 0, z));
          const rod = (a, b, r, mat, seg = 10) =>
            put(new THREE.CylinderGeometry(r, r, a.distanceTo(b), seg), mat, a.clone().add(b).multiplyScalar(0.5), b.clone().sub(a).normalize());
          const box = (w, h, d, pos, mat, rotZ = 0, rotX = 0) => {
            const g = new THREE.BoxGeometry(w, h, d);
            if (rotX) g.rotateX(rotX);
            if (rotZ) g.rotateZ(rotZ);
            put(g, mat, pos);
          };
          const flush = (parent) => {
            for (const [mat, list] of map) {
              const geo = new THREE.BufferGeometry();
              for (const name of ['position', 'normal', 'uv']) {
                const size = name === 'uv' ? 2 : 3;
                const total = list.reduce((n, g) => n + g.attributes[name].count, 0);
                const arr = new Float32Array(total * size);
                let o = 0;
                for (const g of list) {
                  arr.set(g.attributes[name].array, o);
                  o += g.attributes[name].array.length;
                }
                geo.setAttribute(name, new THREE.BufferAttribute(arr, size));
              }
              parent.add(new THREE.Mesh(geo, mat));
            }
            map.clear();
          };
          return { put, cyl, ring, rod, box, flush };
        };

        const R = 0.190;

        // --- 1-Я СТУПЕНЬ (твердотопливный ускоритель с расширяющейся юбкой, УВТ-соплом и полым переходником) ---
        const stage1Group = new THREE.Group();
        const b1 = makeA3Batch();
        const skirtPts = [];
        const skirtInPts = [];
        for (let k = 0; k <= 10; k++) {
          const u = k / 10;
          const r = R + 0.018 * Math.pow(1 - u, 1.25);
          skirtPts.push(new THREE.Vector2(r, -2.10 + u * 0.28));
          skirtInPts.push(new THREE.Vector2(r - 0.011, -2.10 + u * 0.28));
        }
        b1.put(new THREE.LatheGeometry(skirtPts, 36), bodyBrownM, a3V3(0, 0, 0), a3FWD);
        b1.put(new THREE.LatheGeometry(skirtInPts.reverse(), 32), carbonInM, a3V3(0, 0, 0), a3FWD);
        b1.cyl(R - 0.011, R - 0.011, 0.02, -1.86, darkMetalM, 28);

        for (let i = 0; i < 8; i++) {
          const an = (i / 8) * Math.PI * 2;
          const pBot = a3At(an, R + 0.019, -2.09);
          const pTop = a3At(an, R + 0.001, -1.83);
          const dir = pTop.clone().sub(pBot).normalize();
          const len = pBot.distanceTo(pTop);
          const mid = pBot.clone().add(pTop).multiplyScalar(0.5);
          const rib = new THREE.BoxGeometry(0.010, len, 0.020);
          const m = new THREE.Matrix4();
          m.makeBasis(a3At(an, 1, 0), dir, a3V3(-Math.sin(an), Math.cos(an), 0));
          rib.applyMatrix4(m);
          b1.put(rib, darkMetalM, mid);
        }

        b1.ring(R + 0.018, 0.007, -2.10, bodySilverM, 8, 44);
        b1.ring(R + 0.002, 0.0045, -1.82, darkMetalM, 8, 40);
        for (let i = 0; i < 16; i++) {
          const an = (i / 16) * Math.PI * 2;
          b1.put(new THREE.CylinderGeometry(0.004, 0.004, 0.010, 6), bodySilverM, a3At(an, R + 0.010, -2.104), a3FWD);
        }
        for (let i = 0; i < 4; i++) {
          const an = (i / 4) * Math.PI * 2;
          b1.box(0.022, 0.012, 0.062, a3At(an, R + 0.024, -2.055), darkMetalM, an);
          b1.box(0.014, 0.020, 0.024, a3At(an, R + 0.020, -2.025), bodySilverM, an);
        }

        b1.cyl(R, R, 1.60, -1.02, bodyBrownM, 36);

        const isOuter = [new THREE.Vector2(R, -0.22), new THREE.Vector2(R, 0.04)];
        const isInner = [new THREE.Vector2(R - 0.014, 0.04), new THREE.Vector2(R - 0.014, -0.22)];
        b1.put(new THREE.LatheGeometry(isOuter, 36), bodyBrownM, a3V3(0, 0, 0), a3FWD);
        b1.put(new THREE.LatheGeometry(isInner, 32), carbonInM, a3V3(0, 0, 0), a3FWD);
        b1.ring(R - 0.008, 0.006, 0.04, darkMetalM, 8, 44);
        b1.cyl(R - 0.014, R - 0.014, 0.02, -0.22, darkMetalM, 28);

        for (let i = 0; i < 4; i++) {
          const an = (i / 4) * Math.PI * 2 + Math.PI / 4;
          b1.box(0.012, 0.036, 0.056, a3At(an, R - 0.001, -0.09), carbonInM, an);
          b1.box(0.006, 0.044, 0.064, a3At(an, R - 0.003, -0.09), darkMetalM, an);
        }
        b1.cyl(R + 0.001, R + 0.001, 0.008, 0.038, darkMetalM, 36);

        for (const side of [1, -1]) {
          const ang = side > 0 ? Math.PI * 0.25 : Math.PI * 1.25;
          const rMid = R + 0.0055;
          b1.box(0.014, 0.020, 1.76, a3At(ang, rMid, -0.92), darkMetalM, ang);
          for (const cz of [-1.72, -1.36, -0.98, -0.60, -0.24, -0.02]) {
            b1.box(0.017, 0.023, 0.018, a3At(ang, rMid, cz), ringSeamM, ang);
          }
        }

        const s1NozOuter = [];
        const s1NozInner = [];
        for (let k = 0; k <= 12; k++) {
          const u = k / 12;
          s1NozOuter.push(new THREE.Vector2(0.106 + 0.068 * Math.pow(u, 0.72), -1.92 - 0.28 * u));
          s1NozInner.push(new THREE.Vector2(0.092 + 0.072 * Math.pow(u, 0.74), -1.92 - 0.276 * u));
        }
        b1.put(new THREE.LatheGeometry(s1NozOuter, 32), darkMetalM, a3V3(0, 0, 0), a3FWD);
        b1.put(new THREE.LatheGeometry(s1NozInner, 28), carbonInM, a3V3(0, 0, 0), a3FWD);
        b1.ring(0.144, 0.006, -2.04, bodySilverM, 8, 36);
        b1.ring(0.165, 0.006, -2.13, bodySilverM, 8, 36);
        b1.ring(0.172, 0.008, -2.20, darkMetalM, 8, 36);
        for (let i = 0; i < 4; i++) {
          const an = (i / 4) * Math.PI * 2 + Math.PI / 4;
          b1.rod(a3At(an, 0.208, -2.01), a3At(an, 0.158, -2.11), 0.0075, bodySilverM, 8);
        }
        b1.flush(stage1Group);

        const stage1Plume = new THREE.Group();
        const s1Outer = new THREE.Mesh(
          new THREE.ConeGeometry(0.45, 6.2, 12),
          new THREE.MeshBasicMaterial({ color: 0xffae42, transparent: true, opacity: 0.65, depthWrite: false })
        );
        s1Outer.rotation.x = -Math.PI / 2;
        s1Outer.position.z = -5.3;
        const s1Inner = new THREE.Mesh(
          new THREE.ConeGeometry(0.22, 3.6, 10),
          new THREE.MeshBasicMaterial({ color: 0xfffbeb, transparent: true, opacity: 0.96, depthWrite: false })
        );
        s1Inner.rotation.x = -Math.PI / 2;
        s1Inner.position.z = -3.95;
        stage1Plume.add(s1Outer, s1Inner);
        stage1Group.add(stage1Plume);

        // --- 2-Я СТУПЕНЬ (гладкий разгонный блок того же диаметра + высотное сопло + адаптер KV) ---
        const stage2Group = new THREE.Group();
        const b2 = makeA3Batch();
        b2.cyl(R, R, 0.86, 0.47, bodyBrownM, 36);
        b2.cyl(R, R, 0.465, 1.1325, bodyBrownM, 36);
        b2.cyl(R - 0.024, R - 0.046, 0.042, 0.024, darkMetalM, 32);
        b2.cyl(R + 0.0015, R + 0.0015, 0.010, 1.358, darkMetalM, 36);

        for (const side of [1, -1]) {
          const ang = side > 0 ? Math.PI * 0.25 : Math.PI * 1.25;
          const rMid = R + 0.0055;
          b2.box(0.013, 0.019, 1.24, a3At(ang, rMid, 0.68), darkMetalM, ang);
          for (const cz of [0.14, 0.48, 0.86, 1.18]) {
            b2.box(0.018, 0.024, 0.018, a3At(ang, rMid, cz), bodySilverM, ang);
          }
        }
        for (let i = 0; i < 4; i++) {
          const an = (i / 4) * Math.PI * 2;
          b2.box(0.012, 0.036, 0.048, a3At(an, R - 0.001, 1.23), darkMetalM, an);
          b2.put(new THREE.CylinderGeometry(0.010, 0.0065, 0.020, 12), bodySilverM, a3At(an, R + 0.006, 1.23), a3At(an, 1, 0));
          if (i % 2 === 0) {
            b2.box(0.006, 0.068, 0.14, a3At(an + Math.PI / 4, R + 0.001, 1.03), darkMetalM, an + Math.PI / 4);
          }
        }
        b2.cyl(0.118, R - 0.008, 0.058, 1.392, darkMetalM, 36);
        b2.ring(0.116, 0.008, 1.418, bodySilverM, 8, 36);
        for (let i = 0; i < 4; i++) {
          const an = (i / 4) * Math.PI * 2 + Math.PI / 4;
          b2.put(new THREE.CylinderGeometry(0.008, 0.009, 0.036, 10), bodySilverM, a3At(an, 0.142, 1.390), a3FWD);
        }
        for (let i = 0; i < 16; i++) {
          const an = (i / 16) * Math.PI * 2;
          b2.put(new THREE.CylinderGeometry(0.004, 0.004, 0.010, 6), darkMetalM, a3At(an, R - 0.006, 1.368), a3FWD);
        }

        const s2NozOuter = [];
        const s2NozInner = [];
        for (let k = 0; k <= 12; k++) {
          const u = k / 12;
          s2NozOuter.push(new THREE.Vector2(0.072 + 0.070 * Math.pow(u, 0.70), 0.02 - 0.235 * u));
          s2NozInner.push(new THREE.Vector2(0.060 + 0.072 * Math.pow(u, 0.72), 0.02 - 0.231 * u));
        }
        b2.put(new THREE.LatheGeometry(s2NozOuter, 32), darkMetalM, a3V3(0, 0, 0), a3FWD);
        b2.put(new THREE.LatheGeometry(s2NozInner, 28), carbonInM, a3V3(0, 0, 0), a3FWD);
        b2.ring(0.114, 0.005, -0.07, bodySilverM, 8, 36);
        b2.ring(0.135, 0.005, -0.16, bodySilverM, 8, 36);
        b2.ring(0.140, 0.006, -0.212, darkMetalM, 8, 36);
        b2.flush(stage2Group);

        const stage2Plume = new THREE.Group();
        const s2Outer = new THREE.Mesh(
          new THREE.ConeGeometry(0.32, 4.4, 12),
          new THREE.MeshBasicMaterial({ color: 0xffb74d, transparent: true, opacity: 0.62, depthWrite: false })
        );
        s2Outer.rotation.x = -Math.PI / 2;
        s2Outer.position.z = -2.5;
        const s2Inner = new THREE.Mesh(
          new THREE.ConeGeometry(0.15, 2.5, 10),
          new THREE.MeshBasicMaterial({ color: 0xfffef0, transparent: true, opacity: 0.96, depthWrite: false })
        );
        s2Inner.rotation.x = -Math.PI / 2;
        s2Inner.position.z = -1.55;
        stage2Plume.add(s2Outer, s2Inner);
        stage2Plume.visible = false; // Зажигается после отделения 1-й ступени!
        stage2Group.add(stage2Plume);

        // --- СБРАСЫВАЕМЫЙ ГОЛОВНОЙ ОБТЕКАТЕЛЬ (удлинённый тёмно-чёрный конус-оживал, 2 створки со шпангоутами и замками) ---
        const FZ = 1.365;
        const FL = 1.42;
        const ogiveRadius = (u, scale = 1) => Math.max(0.0005, R * scale * Math.pow(1 - u, 0.92));
        const sampleOgive = (uStart, uEnd, steps, scale = 1) => {
          const pts = [];
          for (let k = 0; k <= steps; k++) {
            const u = uStart + (uEnd - uStart) * (k / steps);
            pts.push(new THREE.Vector2(ogiveRadius(u, scale), u * FL * (scale < 1 ? 0.988 : 1)));
          }
          return pts;
        };
        const basePts = sampleOgive(0.0, 0.055, 4, 1.0);
        const bodyPts = sampleOgive(0.055, 0.84, 20, 1.0);
        const tipPts = sampleOgive(0.84, 1.0, 8, 1.0);
        const fullOuterPts = sampleOgive(0.0, 1.0, 28, 1.0);
        const fullInnerPts = sampleOgive(0.0, 1.0, 28, 0.93);

        const makeFairingHalf = (phi) => {
          const half = new THREE.Group();
          const bf = makeA3Batch();
          bf.put(new THREE.LatheGeometry(basePts, 22, phi, Math.PI), fairingBlackM);
          bf.put(new THREE.LatheGeometry(bodyPts, 22, phi, Math.PI), fairingBlackM);
          bf.put(new THREE.LatheGeometry(tipPts, 22, phi, Math.PI), noseTipM);
          bf.put(new THREE.LatheGeometry(fullInnerPts, 22, phi, Math.PI), shellIn);

          for (const uRib of [0.06, 0.28, 0.50, 0.72]) {
            const rIn = ogiveRadius(uRib, 0.92);
            const yRib = uRib * FL * 0.988;
            const ribGeo = new THREE.TorusGeometry(rIn, 0.0055, 6, 22, Math.PI);
            ribGeo.rotateX(Math.PI / 2);
            ribGeo.rotateY(-phi + Math.PI / 2);
            bf.put(ribGeo, darkMetalM, a3V3(0, yRib, 0));
          }
          for (const s of [1, -1]) {
            const rim = new THREE.Shape();
            fullOuterPts.forEach((p, k) => (k ? rim.lineTo(s * p.x, p.y) : rim.moveTo(s * p.x, p.y)));
            for (let k = fullInnerPts.length - 1; k >= 0; k--) rim.lineTo(s * fullInnerPts[k].x, fullInnerPts[k].y);
            const edgeGeo = new THREE.ShapeGeometry(rim);
            edgeGeo.rotateY(Math.PI / 2);
            bf.put(edgeGeo, shellIn);

            for (const uLatch of [0.04, 0.28, 0.54, 0.78]) {
              const rOut = ogiveRadius(uLatch, 1.008);
              const yL = uLatch * FL;
              const latchSign = phi === 0 ? 1 : -1;
              bf.put(new THREE.BoxGeometry(0.011, 0.036, 0.015), bodySilverM, a3V3(latchSign * 0.004, yL, s * rOut));
            }
          }
          bf.flush(half);
          const holder = new THREE.Group();
          half.rotation.x = Math.PI / 2;
          half.position.z = FZ;
          holder.add(half);
          return holder;
        };
        const fairingLeft = makeFairingHalf(0);
        const fairingRight = makeFairingHalf(Math.PI);

        // --- 3-Я СТУПЕНЬ: боевой блок (Kill Vehicle) — открытая титановая ферма с кольцами, двумя золотистыми баками,
        //     соплом сзади и цилиндрической головкой наведения впереди. Детали одного материала слиты в одну сетку ---
        const kvGroup = new THREE.Group();
        kvGroup.visible = false; // Скрыт под обтекателем до ~90 км!
        const kvModel = new THREE.Group();
        kvModel.scale.setScalar(KV_FOLDED); // под обтекателем занимает меньше места, после отделения ступени — в полный размер
        kvModel.position.z = 1.745;
        kvGroup.add(kvModel);
        const kvParts = new Map();
        const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
        const UP = V3(0, 1, 0);
        // Деталь: форма, материал, место и куда смотрит её ось
        const put = (geo, mat, pos, dir) => {
          const g = geo.index ? geo.toNonIndexed() : geo;
          if (dir) g.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir)));
          g.translate(pos.x, pos.y, pos.z);
          if (!kvParts.has(mat)) kvParts.set(mat, []);
          kvParts.get(mat).push(g);
        };
        const FWD = V3(0, 0, 1);
        const cyl = (rf, rb, h, z, mat, seg = 32) => put(new THREE.CylinderGeometry(rf, rb, h, seg), mat, V3(0, 0, z), FWD);
        const ring = (r, tube, z, mat, a = 12, b = 56) => put(new THREE.TorusGeometry(r, tube, a, b), mat, V3(0, 0, z));
        const rod = (a, b, r, mat, seg = 10) => put(new THREE.CylinderGeometry(r, r, a.distanceTo(b), seg), mat, a.clone().add(b).multiplyScalar(0.5), b.clone().sub(a).normalize());
        const at = (ang, r, z) => V3(Math.cos(ang) * r, Math.sin(ang) * r, z);
        const kvLensM = new THREE.MeshStandardMaterial({ color: 0x16324f, emissive: 0x081a2c, metalness: 0.5, roughness: 0.06, transparent: true, opacity: 1 });

        // Заднее силовое кольцо: фланец, внутренний бортик и болты
        ring(0.28, 0.032, -0.82, silverM, 16, 64);
        ring(0.252, 0.012, -0.8, darkMetalM);
        ring(0.3, 0.009, -0.79, darkMetalM);
        for (let i = 0; i < 18; i++) put(new THREE.CylinderGeometry(0.008, 0.008, 0.016, 6), darkMetalM, at((i / 18) * Math.PI * 2, 0.28, -0.856), FWD);

        // Баки: большой и малый, со сварным швом, поясами и штуцерами
        for (const [r, z] of [[0.225, -0.16], [0.142, 0.28]]) {
          put(new THREE.SphereGeometry(r, 40, 28), goldM, V3(0, 0, z));
          ring(r, 0.006, z, silverM, 8, 64);
          ring(r * 0.88, 0.0035, z + r * 0.49, darkMetalM, 6, 48);
          ring(r * 0.88, 0.0035, z - r * 0.49, darkMetalM, 6, 48);
          cyl(0.028, 0.036, 0.03, z + r + 0.008, silverM, 20);
          for (let i = 0; i < 3; i++) {
            const an = (i / 3) * Math.PI * 2 + 0.52;
            put(new THREE.CylinderGeometry(0.014, 0.02, 0.022, 12), silverM, at(an, r + 0.004, z), at(an, 1, 0));
          }
        }
        // Поперечные кольца
        ring(0.21, 0.018, 0.08, silverM);
        ring(0.191, 0.006, 0.08, darkMetalM, 8);
        ring(0.17, 0.016, 0.44, silverM);
        ring(0.151, 0.006, 0.44, darkMetalM, 8);

        // Шесть стержней фермы с наконечниками и хомутами
        for (let i = 0; i < 6; i++) {
          const ang = (i / 6) * Math.PI * 2;
          const pA = at(ang, 0.275, -0.82);
          const pB = at(ang, 0.168, 0.45);
          rod(pA, pB, 0.013, silverM, 14);
          const dir = pB.clone().sub(pA).normalize();
          for (const k of [0.03, 0.97]) put(new THREE.CylinderGeometry(0.019, 0.019, 0.06, 12), darkMetalM, pA.clone().lerp(pB, k), dir);
          put(new THREE.CylinderGeometry(0.018, 0.018, 0.026, 12), darkMetalM, pA.clone().lerp(pB, 0.709), dir);
        }
        // Трубки подачи топлива вдоль стержней и малые двигатели ориентации на среднем кольце
        for (let i = 0; i < 4; i++) {
          const an = (i / 4) * Math.PI * 2 + 0.26;
          const curve = new THREE.CatmullRomCurve3([at(an, 0.05, -0.42), at(an, 0.2, -0.38), at(an, 0.236, -0.16), at(an, 0.206, 0.06), at(an, 0.15, 0.24), at(an, 0.13, 0.46)]);
          put(new THREE.TubeGeometry(curve, 28, 0.0055, 7, false), i % 2 ? darkMetalM : goldM, V3(0, 0, 0));
          const out = at(an, 1, 0);
          put(new THREE.CylinderGeometry(0.02, 0.01, 0.034, 14), darkMetalM, at(an, 0.243, 0.08), out);
          put(new THREE.BoxGeometry(0.03, 0.026, 0.036), silverM, at(an, 0.216, 0.08), out);
        }

        // Головка наведения: корпус с фасками, швы панелей, крышки, бленда и окно
        cyl(0.135, 0.145, 0.4, 0.68, goldM, 40);
        cyl(0.145, 0.153, 0.018, 0.472, silverM, 40);
        cyl(0.124, 0.135, 0.016, 0.888, goldM, 40);
        for (const z of [0.56, 0.68, 0.8]) ring(0.1401 - (z - 0.68) * 0.025, 0.0028, z, darkMetalM, 6, 56);
        for (let i = 0; i < 8; i++) {
          const an = (i / 8) * Math.PI * 2;
          rod(at(an, 0.1435, 0.5), at(an, 0.1345, 0.86), 0.0022, darkMetalM, 6);
          if (i % 2) put(new THREE.BoxGeometry(0.05, 0.008, 0.07), silverM, at(an + 0.39, 0.139, 0.62), at(an + 0.39, 1, 0));
        }
        cyl(0.095, 0.11, 0.06, 0.92, darkMetalM, 40);
        ring(0.092, 0.007, 0.95, silverM, 10, 48);
        cyl(0.084, 0.084, 0.006, 0.952, kvLensM, 40);

        const mergeInto = (parent) => {
          for (const [mat, list] of kvParts) {
            const geo = new THREE.BufferGeometry();
            for (const name of ['position', 'normal', 'uv']) {
              const size = name === 'uv' ? 2 : 3;
              const arr = new Float32Array(list.reduce((n, g) => n + g.attributes[name].count, 0) * size);
              let o = 0;
              for (const g of list) {
                arr.set(g.attributes[name].array, o);
                o += g.attributes[name].array.length;
              }
              geo.setAttribute(name, new THREE.BufferAttribute(arr, size));
            }
            parent.add(new THREE.Mesh(geo, mat));
          }
          kvParts.clear();
        };
        mergeInto(kvModel);

        // Отклоняемое золотистое сопло: раструб, рёбра жёсткости, срез и камера сгорания
        const kvNozzleGroup = new THREE.Group();
        kvNozzleGroup.position.set(0, 0, -0.45);
        const kvBellM = goldM.clone();
        kvBellM.side = THREE.DoubleSide;
        const bell = [];
        for (let k = 0; k <= 14; k++) bell.push(new THREE.Vector2(0.085 + 0.11 * Math.pow(k / 14, 0.72), -0.42 * (k / 14)));
        put(new THREE.LatheGeometry(bell, 40), kvBellM, V3(0, 0, 0.01), FWD);
        for (const k of [0.3, 0.55, 0.8]) ring(0.087 + 0.11 * Math.pow(k, 0.72), 0.004, 0.01 - 0.42 * k, silverM, 8, 44);
        ring(0.195, 0.008, -0.41, silverM, 10, 48);
        cyl(0.05, 0.085, 0.07, 0.045, darkMetalM, 28);
        mergeInto(kvNozzleGroup);
        kvModel.add(kvNozzleGroup);

        group.add(stage1Group, stage2Group, fairingLeft, fairingRight, kvGroup);
        group.userData.arrow3Stages = {
          stage1Group,
          stage1Plume,
          stage2Group,
          stage2Plume,
          fairingLeft,
          fairingRight,
          kvGroup,
          kvNozzleGroup
        };
      } else if (modelType === 'rocket') {
        // Реактивный снаряд РСЗО (точно по фото 2: длинный оливково-зелёный корпус, латунно-золотой наконечник, стальные хвостовые стабилизаторы!)
        const oliveRocketM = new THREE.MeshStandardMaterial({ color: 0x4d6b3c, emissive: 0x3c4c3c, metalness: 0.24, roughness: 0.44, transparent: true, opacity: 1 });
        const goldTipM = new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.78, roughness: 0.24, transparent: true, opacity: 1 });
        const steelFinM = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, emissive: 0x2c343e, metalness: 0.74, roughness: 0.28, transparent: true, opacity: 1 });
        const copperNozM = new THREE.MeshStandardMaterial({ color: 0x8c5a3c, metalness: 0.65, roughness: 0.35, transparent: true, opacity: 1 });

        const len = 3.2;
        const rad = 0.13;

        // Основной оливковый корпус снаряда
        const body = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, len, 16), oliveRocketM);
        body.rotation.x = Math.PI / 2;
        group.add(body);

        // Две тонкие металлические стяжные/стыковочные полосы (как на фото 2)
        [-0.35, 0.55].forEach((rz) => {
          const ring = new THREE.Mesh(new THREE.CylinderGeometry(rad * 1.05, rad * 1.05, 0.055, 16), steelFinM);
          ring.rotation.x = Math.PI / 2;
          ring.position.z = rz;
          group.add(ring);
        });

        // Конический оливковый носовой обтекатель
        const noseBase = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.32, rad, 0.58, 16), oliveRocketM);
        noseBase.rotation.x = Math.PI / 2;
        noseBase.position.z = len * 0.5 + 0.29;
        group.add(noseBase);

        // Фирменный латунно-золотой взрыватель на самом кончике носа
        const goldTip = new THREE.Mesh(new THREE.ConeGeometry(rad * 0.32, 0.24, 14), goldTipM);
        goldTip.rotation.x = Math.PI / 2;
        goldTip.position.z = len * 0.5 + 0.7;
        group.add(goldTip);

        // Серебристо-стальной хвостовой блок + 4 раскрывающихся стабилизатора
        const tailCollar = new THREE.Mesh(new THREE.CylinderGeometry(rad * 1.08, rad * 1.08, 0.54, 16), steelFinM);
        tailCollar.rotation.x = Math.PI / 2;
        tailCollar.position.z = -len * 0.5 + 0.22;
        group.add(tailCollar);

        addCruciformFins(0.48, 0.42, 0.24, 0.04, 0.025, -len * 0.5 + 0.44, rad * 1.04, steelFinM);

        // Медно-тёмное сопло двигателя
        addNozzle(rad * 0.85, rad * 1.05, 0.16, -len * 0.5 - 0.08, copperNozM);

        // Яркий реактивный факел двигателя снаряда (гаснет через 5 секунд после пуска — снаряд летит по инерции!)
        const rocketPlume = new THREE.Group();
        const outerP = new THREE.Mesh(
          new THREE.ConeGeometry(rad * 1.55, 2.8, 12),
          new THREE.MeshBasicMaterial({ color: 0xff8c1a, transparent: true, opacity: 0.78, depthWrite: false })
        );
        outerP.rotation.x = -Math.PI / 2;
        outerP.position.z = -len * 0.5 - 1.52;
        const innerP = new THREE.Mesh(
          new THREE.ConeGeometry(rad * 0.72, 1.55, 10),
          new THREE.MeshBasicMaterial({ color: 0xfffbeb, transparent: true, opacity: 0.96, depthWrite: false })
        );
        innerP.rotation.x = -Math.PI / 2;
        innerP.position.z = -len * 0.5 - 0.92;
        rocketPlume.add(outerP, innerP);
        group.add(rocketPlume);
        group.userData.plumeGroup = rocketPlume;
      } else if (modelType === 'ghadr') {
        // Иранская баллистическая ракета «Гадр»: корпус, стабилизаторы и боевая часть — в ghadr-model.js
        const boosterGroup = new THREE.Group();
        const warheadGroup = new THREE.Group();
        const plumeGroup = new THREE.Group();

        window.GhadrModel.addMissile(this, boosterGroup, warheadGroup);
        addShockDiamonds(-2.55, 0.95, 0.16, 3, plumeGroup);

        const outerP = new THREE.Mesh(
          new THREE.ConeGeometry(0.42, 8.2, 14),
          new THREE.MeshBasicMaterial({ color: 0xff941a, transparent: true, opacity: 0.78, depthWrite: false })
        );
        outerP.rotation.x = -Math.PI / 2;
        outerP.position.z = -6.35;
        const innerP = new THREE.Mesh(
          new THREE.ConeGeometry(0.24, 5.8, 12),
          new THREE.MeshBasicMaterial({ color: 0xfffef5, transparent: true, opacity: 0.99, depthWrite: false })
        );
        innerP.rotation.x = -Math.PI / 2;
        innerP.position.z = -5.1;
        plumeGroup.add(outerP, innerP);
        boosterGroup.add(plumeGroup);

        // Реалистичный плазменный кокон и хвост трения при входе БЧ «Гадр» в атмосферу (<= 30 км)
        const ghadrReentry = this._createReentryFXGroup({
          noseZ: 3.36,
          baseZ: window.GhadrModel.baseZ,
          bowRadius: 0.27, // чуть шире корпуса
          innerLen: 6.2,
          outerLen: 14.5,
          coreColor: 0xffe4b5,
          outerColor: 0xff6b1a
        });
        warheadGroup.add(ghadrReentry.group);

        group.add(boosterGroup, warheadGroup);
        group.userData.boosterGroup = boosterGroup;
        group.userData.warheadGroup = warheadGroup;
        group.userData.plumeGroup = plumeGroup;
        group.userData.reentryFX = ghadrReentry;
      } else if (modelType === 'ballistic') {
        // Иранская баллистическая ракета «Шахаб-3»: корпус, стабилизаторы и боевая часть — в shahab3-model.js
        const boosterGroup = new THREE.Group();
        const warheadGroup = new THREE.Group();
        const plumeGroup = new THREE.Group();

        window.Shahab3Model.addMissile(this, boosterGroup, warheadGroup);
        addShockDiamonds(-2.28, 0.88, 0.18, 3, plumeGroup);

        const outerP = new THREE.Mesh(
          new THREE.ConeGeometry(0.46, 6.8, 14),
          new THREE.MeshBasicMaterial({ color: 0xff8c1a, transparent: true, opacity: 0.74, depthWrite: false })
        );
        outerP.rotation.x = -Math.PI / 2;
        outerP.position.z = -5.45;
        const innerP = new THREE.Mesh(
          new THREE.ConeGeometry(0.24, 4.5, 12),
          new THREE.MeshBasicMaterial({ color: 0xfffef0, transparent: true, opacity: 0.97, depthWrite: false })
        );
        innerP.rotation.x = -Math.PI / 2;
        innerP.position.z = -4.25;
        plumeGroup.add(outerP, innerP);
        boosterGroup.add(plumeGroup);

        // Реалистичный плазменный кокон и хвост трения при входе БЧ «Шахаб-3» в атмосферу (<= 30 км)
        const shahabReentry = this._createReentryFXGroup({
          noseZ: 2.62,
          baseZ: 1.30,
          bowRadius: 0.235, // чуть шире корпуса
          innerLen: 7.4,
          outerLen: 17.5,
          coreColor: 0xfff0cc,
          outerColor: 0xff7824
        });
        warheadGroup.add(shahabReentry.group);

        group.add(boosterGroup, warheadGroup);
        group.userData.boosterGroup = boosterGroup;
        group.userData.warheadGroup = warheadGroup;
        group.userData.plumeGroup = plumeGroup;
        group.userData.reentryFX = shahabReentry;
      } else {
        // Ракета (РСЗО, баллистическая или перехватчик)
        const len = modelType === 'ballistic' ? 3.2 : 2.3;
        const rad = modelType === 'ballistic' ? 0.24 : 0.15;
        const bodyGeo = new THREE.CylinderGeometry(rad * 0.9, rad, len, 10);
        bodyGeo.rotateX(Math.PI / 2);
        group.add(new THREE.Mesh(bodyGeo, bodyMat));

        const noseGeo = new THREE.ConeGeometry(rad * 0.9, len * 0.38, 10);
        noseGeo.rotateX(Math.PI / 2);
        noseGeo.translate(0, 0, len * 0.5 + len * 0.19);
        group.add(new THREE.Mesh(noseGeo, accentMat));

        // Хвостовые стабилизаторы
        const fin1 = new THREE.Mesh(new THREE.BoxGeometry(rad * 4.4, 0.06, len * 0.3), accentMat);
        fin1.position.set(0, 0, -len * 0.38);
        const fin2 = new THREE.Mesh(new THREE.BoxGeometry(0.06, rad * 4.4, len * 0.3), accentMat);
        fin2.position.set(0, 0, -len * 0.38);
        group.add(fin1, fin2);

        // Яркий огненный факел реактивного двигателя в хвосте ракеты
        const flameMat = new THREE.MeshBasicMaterial({
          color: 0xff9f1c,
          transparent: true,
          opacity: 0.92
        });
        const flameGeo = new THREE.ConeGeometry(rad * 1.15, len * 0.85, 8);
        flameGeo.rotateX(-Math.PI / 2);
        flameGeo.translate(0, 0, -len * 0.5 - len * 0.42);
        const flame = new THREE.Mesh(flameGeo, flameMat);
        group.add(flame);

        const coreMat = new THREE.MeshBasicMaterial({
          color: 0xfffbeb,
          transparent: true,
          opacity: 0.95
        });
        const coreGeo = new THREE.ConeGeometry(rad * 0.55, len * 0.5, 8);
        coreGeo.rotateX(-Math.PI / 2);
        coreGeo.translate(0, 0, -len * 0.5 - len * 0.25);
        group.add(new THREE.Mesh(coreGeo, coreMat));
      }

      // Гарантируем отрисовку 3D-модели поверх всех слоёв карты и куполов
      group.traverse((child) => {
        child.renderOrder = 20;
      });
      group.renderOrder = 20;
      this.solidPlume.prepare(modelType, group);

      return group;
    }

    // Деликатная плазменная оболочка ударного обтекания на самом носу БЧ («Гадр» / «Шахаб-3»)
    _createReentryFXGroup(cfg) {
      const group = new THREE.Group();
      group.visible = false;

      const bowLen = Math.max(0.4, cfg.noseZ - cfg.baseZ + 0.16);
      const bowMat = new THREE.MeshBasicMaterial({
        map: this.reentryBowTex,
        color: cfg.coreColor,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      });
      const bowMesh = new THREE.Mesh(
        new THREE.ConeGeometry(cfg.bowRadius * 1.06, bowLen, 20, 1, true),
        bowMat
      );
      bowMesh.rotation.x = Math.PI / 2;
      bowMesh.position.z = cfg.noseZ - bowLen * 0.5 + 0.06;
      group.add(bowMesh);

      return {
        group,
        bowMat
      };
    }

    // Вспомогательная заготовка гладкой текстурированной billboard-ленты в мировых координатах
    _makeRibbonLayer(maxPts, texture, blending, renderOrder) {
      const maxSegs = maxPts - 1;
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(maxSegs * 6 * 3);
      const col = new Float32Array(maxSegs * 6 * 3);
      const uv = new Float32Array(maxSegs * 6 * 2);
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setDrawRange(0, 0);

      const mat = new THREE.MeshBasicMaterial({
        map: texture,
        vertexColors: true,
        transparent: true,
        opacity: 0,
        blending,
        depthWrite: false,
        side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = renderOrder;
      mesh.visible = false;
      this.simGroup.add(mesh);

      return { mesh, geo, mat, pos, col, uv };
    }

    // Мировой 3D-шлейф входа БЧ в атмосферу в честном реальном масштабе (без вибрации: аналитическая кривая)
    _createReentryWake(modelType) {
      const maxPts = 28;
      const smokePts = 24;

      const plasma = this._makeRibbonLayer(maxPts, this.reentryRibbonTex, THREE.AdditiveBlending, 21);
      const smoke = this._makeRibbonLayer(smokePts, this.reentrySmokeTex, THREE.NormalBlending, 20);

      const lineGeo = new THREE.BufferGeometry();
      const linePos = new Float32Array(maxPts * 3);
      const lineCol = new Float32Array(maxPts * 3);
      lineGeo.setAttribute('position', new THREE.BufferAttribute(linePos, 3));
      lineGeo.setAttribute('color', new THREE.BufferAttribute(lineCol, 3));
      lineGeo.setDrawRange(0, 0);

      const lineMat = new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const coreLine = new THREE.Line(lineGeo, lineMat);
      coreLine.frustumCulled = false;
      coreLine.renderOrder = 21;
      coreLine.visible = false;
      this.simGroup.add(coreLine);

      const glowMat = new THREE.SpriteMaterial({
        map: this.glowTex,
        color: modelType === 'ballistic' ? 0xffd79e : 0xffaa58,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const glowSprite = new THREE.Sprite(glowMat);
      glowSprite.renderOrder = 22;
      glowSprite.visible = false;
      this.simGroup.add(glowSprite);

      return {
        maxPts,
        smokePts,
        plasma,
        smoke,
        coreLine,
        lineGeo,
        lineMat,
        linePos,
        lineCol,
        glowSprite,
        glowMat,
        active: false
      };
    }

    _disposeReentryWake(wake, fadeOut = false) {
      if (!wake) return;
      if (wake.glowSprite) {
        this.simGroup.remove(wake.glowSprite);
        wake.glowMat.dispose();
      }
      if (fadeOut && wake.active && wake.plasma.mat.opacity > 0.015) {
        this.fadingWakes.push({
          ribbonMesh: wake.plasma.mesh,
          ribbonGeo: wake.plasma.geo,
          ribbonMat: wake.plasma.mat,
          smokeMesh: wake.smoke.mesh,
          smokeGeo: wake.smoke.geo,
          smokeMat: wake.smoke.mat,
          coreLine: wake.coreLine,
          lineGeo: wake.lineGeo,
          lineMat: wake.lineMat,
          startRibbonOp: wake.plasma.mat.opacity,
          startSmokeOp: wake.smoke.mat.opacity,
          startLineOp: wake.lineMat.opacity,
          life: 0.85,
          maxLife: 0.85
        });
        return;
      }
      this.simGroup.remove(wake.plasma.mesh, wake.smoke.mesh, wake.coreLine);
      wake.plasma.geo.dispose();
      wake.plasma.mat.dispose();
      wake.smoke.geo.dispose();
      wake.smoke.mat.dispose();
      wake.lineGeo.dispose();
      wake.lineMat.dispose();
    }

    // Поперечник ленты в каждой точке без перекрутов: касательная — средняя двух соседних направлений, бок не меняет сторону
    // от точки к точке, а там, где смотрим вдоль следа и бок не определён, держится прежний. На крутом изгибе (на экране)
    // полуширина не больше радиуса поворота, и сужение плавно расходится на соседние точки: внутренний край не складывается в зубья
    _ribbonFrame(pts, camPos, halfWidthFn) {
      const n = pts.length, F = [], dir = [];
      for (let i = 0; i < n - 1; i++) {
        const x = pts[i + 1].x - pts[i].x, y = pts[i + 1].y - pts[i].y, z = pts[i + 1].z - pts[i].z, l = Math.hypot(x, y, z);
        dir.push(l > 1e-10 ? [x / l, y / l, z / l, l] : null);
      }
      let px = 0, py = 0, pz = 0, known = false;
      for (let i = 0; i < n; i++) {
        const p = pts[i], a = dir[i - 1] || dir[i] || [0, 0, 0, 0], b = dir[i] || a;
        let tx = a[0] + b[0], ty = a[1] + b[1], tz = a[2] + b[2];
        const tl = Math.hypot(tx, ty, tz) || 1;
        tx /= tl; ty /= tl; tz /= tl;
        let vx = camPos.x - p.x, vy = camPos.y - p.y, vz = camPos.z - p.z;
        const vl = Math.hypot(vx, vy, vz) || 1;
        vx /= vl; vy /= vl; vz /= vl;
        let x = ty * vz - tz * vy, y = tz * vx - tx * vz, z = tx * vy - ty * vx;
        const across = Math.hypot(x, y, z); // синус угла между следом и взглядом
        if (known) {
          if (x * px + y * py + z * pz < 0) { x = -x; y = -y; z = -z; }
          const keep = 0.12 * Math.max(0, 1 - across / 0.3); // почти вдоль взгляда бок поворачивается не рывком
          x += px * keep; y += py * keep; z += pz * keep;
        }
        const l = Math.hypot(x, y, z);
        const g = { x: px, y: py, z: pz, w: halfWidthFn(n > 1 ? i / (n - 1) : 0) };
        if (l > 1e-4) {
          g.x = px = x / l; g.y = py = y / l; g.z = pz = z / l;
          if (!known) for (const q of F) { q.x = px; q.y = py; q.z = pz; }
          known = true;
        }
        if (i > 0 && i < n - 1 && dir[i - 1] && dir[i]) {
          const flat = (d) => { const k = d[0] * vx + d[1] * vy + d[2] * vz; return [d[0] - vx * k, d[1] - vy * k, d[2] - vz * k]; };
          const A = flat(a), B = flat(b), la = Math.hypot(A[0], A[1], A[2]), lb = Math.hypot(B[0], B[1], B[2]);
          if (la > 1e-6 && lb > 1e-6) {
            const c = Math.max(-1, Math.min(1, (A[0] * B[0] + A[1] * B[1] + A[2] * B[2]) / (la * lb))), t = Math.sqrt((1 - c) / Math.max(1e-6, 1 + c)); // тангенс половины поворота
            if (t > 0.02) g.w = Math.max(g.w * 0.2, Math.min(g.w, Math.min(la * a[3], lb * b[3]) / t));
          }
        }
        F.push(g);
      }
      if (!known) for (const q of F) q.x = 1;
      for (let i = 1; i < n; i++) F[i].w = Math.min(F[i].w, F[i - 1].w * 1.35 + 1e-7);
      for (let i = n - 2; i >= 0; i--) F[i].w = Math.min(F[i].w, F[i + 1].w * 1.35 + 1e-7);
      return F;
    }

    // Заполняет гладкую billboard-ленту вдоль массива аналитических точек траектории
    _fillSmoothRibbon(layer, pts, camPos, halfWidthFn, colorFn, lineOut = null) {
      const n = pts.length;
      if (n < 2) {
        layer.mesh.visible = false;
        if (lineOut) lineOut.coreLine.visible = false;
        return;
      }

      const frame = this._ribbonFrame(pts, camPos, halfWidthFn);
      const sides = [];
      const cols = [];
      const us = [];

      for (let i = 0; i < n; i++) {
        const p = pts[i];
        const u = i / (n - 1); // 0 = хвост, 1 = нос БЧ
        const g = frame[i];
        sides.push([g.x * g.w, g.y * g.w, g.z * g.w]);
        const c = colorFn(u);
        cols.push(c);
        us.push(u);

        if (lineOut) {
          const li = i * 3;
          lineOut.linePos[li] = p.x;
          lineOut.linePos[li + 1] = p.y;
          lineOut.linePos[li + 2] = p.z;
          const lf = Math.pow(u, 2.2);
          lineOut.lineCol[li] = c[0] * lf;
          lineOut.lineCol[li + 1] = c[1] * lf;
          lineOut.lineCol[li + 2] = c[2] * lf;
        }
      }

      const rPos = layer.pos;
      const rCol = layer.col;
      const rUv = layer.uv;
      let vOff = 0;
      let uvOff = 0;

      for (let i = 0; i < n - 1; i++) {
        const p0 = pts[i];
        const p1 = pts[i + 1];
        const s0 = sides[i];
        const s1 = sides[i + 1];
        const c0 = cols[i];
        const c1 = cols[i + 1];
        const u0 = us[i];
        const u1 = us[i + 1];

        const aX = p0.x - s0[0], aY = p0.y - s0[1], aZ = p0.z - s0[2];
        const bX = p0.x + s0[0], bY = p0.y + s0[1], bZ = p0.z + s0[2];
        const cX = p1.x - s1[0], cY = p1.y - s1[1], cZ = p1.z - s1[2];
        const dX = p1.x + s1[0], dY = p1.y + s1[1], dZ = p1.z + s1[2];

        // Треугольник 1: A(u0,0), B(u0,1), C(u1,0)
        rPos[vOff] = aX; rPos[vOff + 1] = aY; rPos[vOff + 2] = aZ;
        rCol[vOff] = c0[0]; rCol[vOff + 1] = c0[1]; rCol[vOff + 2] = c0[2];
        rUv[uvOff] = u0; rUv[uvOff + 1] = 0;
        vOff += 3; uvOff += 2;

        rPos[vOff] = bX; rPos[vOff + 1] = bY; rPos[vOff + 2] = bZ;
        rCol[vOff] = c0[0]; rCol[vOff + 1] = c0[1]; rCol[vOff + 2] = c0[2];
        rUv[uvOff] = u0; rUv[uvOff + 1] = 1;
        vOff += 3; uvOff += 2;

        rPos[vOff] = cX; rPos[vOff + 1] = cY; rPos[vOff + 2] = cZ;
        rCol[vOff] = c1[0]; rCol[vOff + 1] = c1[1]; rCol[vOff + 2] = c1[2];
        rUv[uvOff] = u1; rUv[uvOff + 1] = 0;
        vOff += 3; uvOff += 2;

        // Треугольник 2: B(u0,1), D(u1,1), C(u1,0)
        rPos[vOff] = bX; rPos[vOff + 1] = bY; rPos[vOff + 2] = bZ;
        rCol[vOff] = c0[0]; rCol[vOff + 1] = c0[1]; rCol[vOff + 2] = c0[2];
        rUv[uvOff] = u0; rUv[uvOff + 1] = 1;
        vOff += 3; uvOff += 2;

        rPos[vOff] = dX; rPos[vOff + 1] = dY; rPos[vOff + 2] = dZ;
        rCol[vOff] = c1[0]; rCol[vOff + 1] = c1[1]; rCol[vOff + 2] = c1[2];
        rUv[uvOff] = u1; rUv[uvOff + 1] = 1;
        vOff += 3; uvOff += 2;

        rPos[vOff] = cX; rPos[vOff + 1] = cY; rPos[vOff + 2] = cZ;
        rCol[vOff] = c1[0]; rCol[vOff + 1] = c1[1]; rCol[vOff + 2] = c1[2];
        rUv[uvOff] = u1; rUv[uvOff + 1] = 0;
        vOff += 3; uvOff += 2;
      }

      layer.geo.attributes.position.needsUpdate = true;
      layer.geo.attributes.color.needsUpdate = true;
      layer.geo.attributes.uv.needsUpdate = true;
      layer.geo.setDrawRange(0, (n - 1) * 6);

      if (lineOut) {
        lineOut.lineGeo.attributes.position.needsUpdate = true;
        lineOut.lineGeo.attributes.color.needsUpdate = true;
        lineOut.lineGeo.setDrawRange(0, n);
      }
    }

    // Расчёт и отрисовка идеально плавного атмосферного шлейфа БЧ «Гадр» / «Шахаб-3» от 30 км и ниже (без вибрации)
    _updateReentryFX(threat, pos, nextPos, camDist) {
      const wake = threat.reentryWake;
      const fx = threat.mesh && threat.mesh.userData ? threat.mesh.userData.reentryFX : null;
      if (!wake && !fx) return;

      const altKm = pos.y / window.KM_TO_UNITS;
      const isDescending = threat.t > 0.5 && nextPos.y < pos.y;
      const speedKmS = threat.currentSpeedKmS || 0;
      const inReentryZone = isDescending && altKm <= 30 && speedKmS >= 1.0;

      if (!inReentryZone) {
        if (fx) fx.group.visible = false;
        if (wake) {
          wake.active = false;
          wake.plasma.mesh.visible = false;
          wake.smoke.mesh.visible = false;
          wake.coreLine.visible = false;
          wake.glowSprite.visible = false;
        }
        return;
      }

      const isShahab = threat.modelType === 'ballistic';
      // Плавное нарастание трения с 30 км вниз по мере уплотнения атмосферы (никакого мигания и вибрации)
      const depthFrac = Math.max(0, Math.min(1, (30 - altKm) / 30));
      const atmRamp = Math.pow(depthFrac, 0.78);
      const speedFactor = Math.max(0.28, Math.min(1.12, (speedKmS - 0.85) / 2.35));
      const intensity = Math.min(1, atmRamp * speedFactor);

      // Видимость шлейфа строго в радиусе до 50–150 км с плавным уменьшением размера и яркости по отдалению!
      // (KM_TO_UNITS = 0.25 => 50 км = 12.5 ед., 150 км = 37.5 ед.)
      const camDistKm = camDist / window.KM_TO_UNITS;
      let distFade = 1;
      let distSizeScale = 1;
      if (camDistKm > 50) {
        if (camDistKm < 150) {
          const k = (camDistKm - 50) / 100; // 0 на 50 км -> 1 на 150 км
          distFade = Math.pow(1 - k, 1.45);
          distSizeScale = 1 - 0.72 * k; // плавное уменьшение размера по отдалению
        } else {
          distFade = 0;
          distSizeScale = 0;
        }
      }

      // 1. Мягкий плазменный кокон обтекания на носу 3D-модели БЧ
      if (fx) {
        fx.group.visible = intensity > 0.01 && distFade > 0.01;
        if (fx.group.visible) {
          fx.bowMat.opacity = 0.48 * intensity * distFade;
        }
      }

      if (!wake) return;
      wake.active = true;

      if (distFade <= 0.004 || intensity <= 0.01) {
        wake.plasma.mesh.visible = false;
        wake.smoke.mesh.visible = false;
        wake.coreLine.visible = false;
        wake.glowSprite.visible = false;
        return;
      }

      // 2. Аналитическое сэмплирование строго вдоль реальной траектории БЧ — 0% вибрации на любой скорости!
      const epsT = 0.0008;
      const prevSamplePos = this._threatPosAt(threat, Math.max(0.5, threat.t - epsT));
      const dsPerT = Math.max(1e-4, pos.distanceTo(prevSamplePos) / epsT);

      // Точка входа в 30 км на нисходящей ветви: 4 * peakY * t * (1 - t) = 30 * KM_TO_UNITS
      const reentryY = 30 * window.KM_TO_UNITS;
      const ratio30 = Math.min(0.999, reentryY / Math.max(reentryY + 1e-4, threat.peakY));
      const tAt30 = 0.5 + 0.5 * Math.sqrt(Math.max(0, 1 - ratio30));
      const maxAvailDt = Math.max(0.0001, threat.t - tAt30);

      // Реальные физические длины (уменьшаются при отдалении камеры в диапазоне 50–150 км):
      const plasmaLenUnits = (isShahab ? 0.72 : 0.48) * (0.22 + 0.78 * intensity) * distSizeScale;
      const smokeLenUnits = (isShahab ? 1.22 : 0.85) * (0.25 + 0.75 * intensity) * distSizeScale;
      const dtPlasma = Math.min(maxAvailDt, plasmaLenUnits / dsPerT);
      const dtSmoke = Math.min(maxAvailDt, smokeLenUnits / dsPerT);

      const camPos = this.camera.position;
      const fwdDir = nextPos.clone().sub(pos);
      if (fwdDir.lengthSq() > 1e-12) fwdDir.normalize();
      else fwdDir.set(0, -1, 0);
      // Точка носа отделённой БЧ (в мировых единицах впереди центра узла под реальный масштаб 4.5–5 м)
      const noseOffsetUnits = (isShahab ? 0.00078 : 0.00115);
      const noseWorldPos = pos.clone().addScaledVector(fwdDir, noseOffsetUnits);

      // Сэмплируем плазменный след (начинается плавно от обтекания носа БЧ и тянется назад по дуге)
      const plasmaPts = [];
      const nP = wake.maxPts;
      for (let i = 0; i < nP; i++) {
        const frac = i / (nP - 1);
        if (i === nP - 1) {
          plasmaPts.push(noseWorldPos);
        } else {
          const tVal = threat.t - dtPlasma * (1 - Math.pow(frac, 0.82));
          plasmaPts.push(this._threatPosAt(threat, Math.max(0.5, Math.min(threat.t, tVal))));
        }
      }

      const plasmaBaseW = (isShahab ? 0.00044 : 0.00036) * (0.7 + 0.45 * intensity) * distSizeScale;
      this._fillSmoothRibbon(
        wake.plasma,
        plasmaPts,
        camPos,
        (u) => plasmaBaseW * (0.45 + 1.35 * Math.pow(Math.sin(u * Math.PI * 0.82), 0.75)),
        (u) => {
          // Реалистичный градиент цветовой температуры (текстура уже даёт плавный спад альфы!)
          const r = 0.72 + 0.28 * u;
          const g = isShahab ? 0.22 + 0.66 * Math.pow(u, 1.3) : 0.18 + 0.56 * Math.pow(u, 1.35);
          const b = isShahab ? 0.04 + 0.46 * Math.pow(u, 2.3) : 0.03 + 0.30 * Math.pow(u, 2.5);
          return [r, g, b];
        },
        wake
      );
      wake.plasma.mat.opacity = (isShahab ? 0.56 : 0.48) * intensity * distFade;
      wake.plasma.mesh.visible = dtPlasma > 1e-5;

      // Тончайшее ядро для средних дистанций (до 150 км, сдержанное и плавно исчезающее)
      wake.lineMat.opacity = (isShahab ? 0.34 : 0.28) * intensity * distFade;
      wake.coreLine.visible = dtPlasma > 1e-5 && camDist > 0.5;

      // Сэмплируем тонкий абляционно-дымный след позади плазмы (виден до ~95 км)
      const smokePts = [];
      const nS = wake.smokePts;
      for (let i = 0; i < nS; i++) {
        const frac = i / (nS - 1);
        const tVal = threat.t - dtSmoke * (1 - frac);
        smokePts.push(this._threatPosAt(threat, Math.max(0.5, Math.min(threat.t, tVal))));
      }
      const smokeBaseW = (isShahab ? 0.00095 : 0.00078) * (0.75 + 0.45 * intensity) * distSizeScale;
      this._fillSmoothRibbon(
        wake.smoke,
        smokePts,
        camPos,
        (u) => smokeBaseW * (1.35 - 0.85 * u), // чуть шире в рассеивающемся хвосте, узкий у БЧ
        (u) => {
          // Тёплый дымчатый оттенок ближе к плазме, пепельно-серый дальше
          const warm = Math.pow(u, 2.0) * 0.25;
          return [0.76 + warm, 0.72 + warm * 0.4, 0.70 - warm * 0.3];
        }
      );
      wake.smoke.mat.opacity = (isShahab ? 0.16 : 0.14) * intensity * distFade;
      wake.smoke.mesh.visible = dtSmoke > 1e-5 && camDistKm < 95;

      // Мягкий физический ореол раскалённого носа в реальных мировых единицах (уменьшается с отдалением)
      const glowWorldSize = ((isShahab ? 0.0032 : 0.0026) + (isShahab ? 0.0024 : 0.0020) * intensity) * distSizeScale;
      wake.glowSprite.position.copy(noseWorldPos);
      wake.glowSprite.scale.set(glowWorldSize, glowWorldSize, 1);
      wake.glowMat.opacity = (isShahab ? 0.26 : 0.22) * intensity * distFade;
      wake.glowSprite.visible = glowWorldSize > 0.0002;
    }

    // Цепочка эшелонированной ПВО / ПРО (Layered Defense Handoff / Battle Management System)
    _getDefenseChainForThreat(modelType) {
      const cfg = this.scenarioConfig || {};
      const a3MinAlt = cfg.arrow3MinAltKm || 100;
      if (modelType === 'ballistic') {
        // Шахаб-3 (космос): Хец-3 -> Хец-2 (в пределах <= 100 км) -> Праща Давида (конечная стадия 1..70 км)
        return [
          { id: 'arrow-3', minAltKm: a3MinAlt, maxAltKm: 400, maxRangeKm: 2400, terminalOnly: false },
          { id: 'arrow-2', minAltKm: 10, maxAltKm: 50, maxRangeKm: 150, terminalOnly: true },
          { id: 'davids-sling', minAltKm: 1, maxAltKm: 25, maxRangeKm: 75, terminalOnly: true }
        ];
      }
      if (modelType === 'ghadr') {
        // В сценариях 2024 года «Хец-3» работает по «Гадр» первым эшелоном (выше a3MinAlt), при промахе/исчерпании — Handoff на «Хец-2» / «Пращу Давида»
        if (cfg.arrow3FirstForGhadr) {
          return [
            { id: 'arrow-3', minAltKm: a3MinAlt, maxAltKm: 400, maxRangeKm: 2400, terminalOnly: false },
            { id: 'arrow-2', minAltKm: 10, maxAltKm: 50, maxRangeKm: 150, terminalOnly: true },
            { id: 'davids-sling', minAltKm: 1, maxAltKm: 25, maxRangeKm: 75, terminalOnly: true }
          ];
        }
        // Гадр (атм.): Хец-2 -> Хец-3 (строго свыше 100 км высоты!) -> Праща Давида (1..70 км)
        return [
          { id: 'arrow-2', minAltKm: 10, maxAltKm: 50, maxRangeKm: 150, terminalOnly: false },
          { id: 'arrow-3', minAltKm: a3MinAlt, maxAltKm: 400, maxRangeKm: 2400, terminalOnly: false },
          { id: 'davids-sling', minAltKm: 1, maxAltKm: 25, maxRangeKm: 75, terminalOnly: true }
        ];
      }
      if (modelType === 'cruise') {
        // Крылатая «Сумар»: Праща Давида -> Железный купол
        return [
          { id: 'davids-sling', minAltKm: 0.2, maxAltKm: 25, maxRangeKm: 180, terminalOnly: false },
          { id: 'iron-dome', minAltKm: 0, maxAltKm: 10.5, maxRangeKm: 70, terminalOnly: false }
        ];
      }
      if (modelType === 'uav' && cfg.noUavForDavidsSling) {
        // Запрет «Праще Давида» тратить ракеты на БПЛА — только «Железный купол»
        return [{ id: 'iron-dome', minAltKm: 0, maxAltKm: 10.5, maxRangeKm: 70, terminalOnly: false }];
      }
      // БПЛА (uav) и РСЗО (rocket): Железный купол -> Праща Давида (строго выше 1 км высоты до предела 70 км!)
      return [
        { id: 'iron-dome', minAltKm: 0, maxAltKm: 10.5, maxRangeKm: 70, terminalOnly: false },
        { id: 'davids-sling', minAltKm: 1, maxAltKm: 25, maxRangeKm: 75, terminalOnly: false }
      ];
    }

    // Единый расчёт характеристик перехватчика для BMC-прогноза и реального пуска
    _getInterceptorProfile(sys, threat, withRandom = false) {
      const sid = sys.typeId || sys.id;
      const icBoostMap = {
        'iron-dome': 6.0,
        'davids-sling': 18.0,
        'arrow-2': 35.0,
        'arrow-3': 50.0
      };
      const boostSec = icBoostMap[sid] || 6.0;
      const ratedMaxKmS = sys.speedKmS || 0.75;
      const targetPeakKm = (threat.peakY || 0) / window.KM_TO_UNITS;
      const randVar = withRandom ? 0.94 + Math.random() * 0.1 : 0.98;
      let speedFactor = 0.88;
      if (sid === 'davids-sling') {
        speedFactor = Math.min(0.98, 0.56 + (Math.min(70, targetPeakKm) / 70) * 0.38);
      } else if (sid === 'iron-dome') {
        speedFactor = threat.modelType === 'uav' ? 0.76 : 0.88;
      } else if (sid === 'arrow-2') {
        speedFactor = Math.min(0.97, 0.76 + (Math.min(100, targetPeakKm) / 100) * 0.2);
      } else if (sid === 'arrow-3') {
        speedFactor = Math.min(0.99, 0.84 + (Math.min(400, targetPeakKm) / 400) * 0.14);
      }
      const icSpeedKmS = Math.min(ratedMaxKmS, ratedMaxKmS * speedFactor * randVar);
      return { boostSec, icSpeedKmS };
    }

    // Реалистичная оценка перехвата для КОНКРЕТНОЙ батареи (радиус, высота, и запрет безнадёжной погони вдогон!)
    _evaluateBatteryForThreat(threat, sys, rule, allowPreDescent = false) {
      const sid = sys.typeId || sys.id;
      const batPos = sys.launcherPos || new THREE.Vector3(sys.centerXZ.x, 0, sys.centerXZ.z);
      const { boostSec, icSpeedKmS } = this._getInterceptorProfile(sys, threat, false);

      // Если есть origin/target — проверяем полную кинематику встречи
      if (!threat.origin || !threat.target) {
        return { sys, rule, solved: null, readyToFire: false, scoreT: 1 };
      }

      // Проверка, пролетает ли вообще траектория угрозы в пределах радиуса этой батареи (до решателя встречи: он в десятки раз дороже)
      const minDistToTrajKm = (() => {
        let best = Infinity;
        for (let k = 0; k <= 12; k++) {
          const tt = threat.t + (1 - threat.t) * (k / 12);
          const p = this._threatPosAt(threat, Math.min(1, tt));
          const d = Math.hypot(p.x - batPos.x, p.z - batPos.z) / window.KM_TO_UNITS;
          if (d < best) best = d;
        }
        return best;
      })();
      if (minDistToTrajKm > rule.maxRangeKm * 1.02) {
        return null;
      }

      const solved = this._solveExactIntercept(batPos, 0, sid === 'davids-sling' ? 'stunner' : boostSec, icSpeedKmS, threat);
      const hitPt = solved.point;
      const hitAltKm = hitPt.y / window.KM_TO_UNITS;
      const hitDistKm = Math.hypot(hitPt.x - batPos.x, hitPt.z - batPos.z) / window.KM_TO_UNITS;

      // Направление полёта угрозы в горизонтальной плоскости
      const thDx = threat.target.x - threat.origin.x;
      const thDz = threat.target.z - threat.origin.z;
      const thLen = Math.hypot(thDx, thDz) || 1;
      const thDirX = thDx / thLen;
      const thDirZ = thDz / thLen;

      // Направление от батареи к точке встречи: chaseDot > 0 означает ПОГОНЮ ВДОГОН за убегающей целью!
      const hDx = hitPt.x - batPos.x;
      const hDz = hitPt.z - batPos.z;
      const hLen = Math.hypot(hDx, hDz) || 1;
      const chaseDot = (hDx / hLen) * thDirX + (hDz / hLen) * thDirZ;

      // Расстояние от этой батареи до точки падения угрозы (прикрывает ли батарея район падения)
      const impactFromBatKm =
        Math.hypot(threat.target.x - batPos.x, threat.target.z - batPos.z) / window.KM_TO_UNITS;

      // Динамическая зона поражения (DLZ — Dynamic Launch Zone):
      // На встречном курсе (chaseDot <= 0) комплекс использует полную паспортную дальность;
      // при стрельбе под догонным углом (chaseDot > 0) эффективная дальность реально сокращается из-за потери энергии!
      let effectiveMaxRangeKm = rule.maxRangeKm;
      if (sid === 'iron-dome') {
        if (chaseDot > 0.78 && impactFromBatKm > 20) {
          return null; // Чистая погоня строго в хвост за далёкой ракетой физически неэффективна
        }
        if (chaseDot > 0) {
          effectiveMaxRangeKm = rule.maxRangeKm * Math.max(0.18, 1 - 0.78 * chaseDot);
        }
      } else if (chaseDot > 0.45) {
        effectiveMaxRangeKm = rule.maxRangeKm * Math.max(0.35, 1 - 0.55 * (chaseDot - 0.45));
        if (chaseDot > 0.75 && impactFromBatKm > 45 && icSpeedKmS <= (threat.maxSpeedKmS || 1) * 1.45) {
          return null;
        }
      }

      const inEnvelopeNow =
        solved.hitT < 0.992 &&
        hitDistKm <= effectiveMaxRangeKm &&
        hitAltKm >= rule.minAltKm &&
        hitAltKm <= rule.maxAltKm &&
        (!rule.terminalOnly || (threat.t >= 0.5 && solved.hitT >= 0.55));

      // Реальная баллистическая доктрина выбора момента пуска (post-apogee / terminal window):
      // - «Железный купол» по РСЗО не стреляет в апогей над территорией врага: ждёт прохождения апогея
      //   и перехватывает на нисходящей ветви (solved.hitT >= 0.68) вблизи защищаемого района!
      // - «Праща Давида» по баллистике и «Хец-2» перехватывают строго после апогея (solved.hitT >= 0.56).
      // - «Хец-3» сбивает в космосе на маршевом/апогейном участке (solved.hitT >= 0.45).
      let optimalFireWindow = true;
      if (inEnvelopeNow && !threat.isCruise) {
        const totalDistKm =
          Math.hypot(threat.target.x - threat.origin.x, threat.target.z - threat.origin.z) / window.KM_TO_UNITS;

        if (sid === 'iron-dome' && threat.modelType === 'rocket') {
          // Перехват РСЗО на нисходящей ветви на высоте 2–5 км (не выше 5): чем дальше летит ракета, тем выше точка
          // встречи (~2 км для ближних, до 5 км для дальних). Пуск — в момент, когда расчётная высота встречи опустилась
          // до этой отметки; у низких траекторий отметка ниже апогея. Физика и решатель встречи не меняются
          const peakKm = (threat.peakY || 0) / window.KM_TO_UNITS;
          let wantAltKm = 3.8 + 2.4 * Math.max(0, Math.min(1, (totalDistKm - 15) / 55)); // встреча 3,8–6,2 км
          // у каждого РСЗО своя отметка (обстановка: загрузка расчёта, уточнение трека): разброс ±0,9 км внутри 3,5–6,8 км
          if (threat.interceptAltJitterKm === undefined) threat.interceptAltJitterKm = (Math.random() - 0.5) * 1.8;
          wantAltKm = Math.max(3.5, Math.min(6.8, wantAltKm + threat.interceptAltJitterKm));
          wantAltKm = Math.min(wantAltKm, Math.max(0.6, peakKm * 0.85));
          if (threat.interceptAltKm) wantAltKm = Math.min(threat.interceptAltKm, peakKm * 0.8); // высоту встречи задал сценарий
          const pastApogee = solved.hitT >= 0.5;
          const descendedToBand = hitAltKm <= wantAltKm;
          const mustFireNow = hitAltKm <= 7 && (solved.hitT >= 0.97 || threat.t >= 0.9); // крайний срок, если отметку проскочили
          optimalFireWindow = (pastApogee && descendedToBand) || mustFireNow;
        } else if (sid === 'davids-sling') {
          optimalFireWindow = solved.hitT >= 0.58;
        } else if (sid === 'arrow-2') {
          const needStageSep = (threat.modelType === 'ballistic' || threat.modelType === 'ghadr') && ((threat.peakY || 0) / window.KM_TO_UNITS) >= 25;
          const sepDone = !needStageSep || threat.stageSeparated || threat.t >= 0.52;
          const trailerHold = !this.trailerRunning || this.stageSlowMoTimer <= 0;
          optimalFireWindow = solved.hitT >= 0.56 && sepDone && trailerHold;
        } else if (sid === 'arrow-3') {
          const needStageSep = (threat.modelType === 'ballistic' || threat.modelType === 'ghadr') && ((threat.peakY || 0) / window.KM_TO_UNITS) >= 25;
          const sepDone = !needStageSep || threat.stageSeparated || threat.t >= 0.45;
          const trailerHold = !this.trailerRunning || this.stageSlowMoTimer <= 0;
          optimalFireWindow = solved.hitT >= 0.45 && sepDone && trailerHold;
        }
      }

      if (!inEnvelopeNow || !optimalFireWindow) {
        // Батарея держит цель на радаре (сопровождение / подготовка) до входа в оптимальное окно перехвата!
        const canHoldTrack =
          inEnvelopeNow ||
          (allowPreDescent && impactFromBatKm <= rule.maxRangeKm * 1.15);
        if (canHoldTrack) {
          const curPos = threat.currentPos || this._threatPosAt(threat, Math.min(1, threat.t));
          const altNowKm = curPos.y / window.KM_TO_UNITS;
          if (threat.t > 0.52 && altNowKm < rule.minAltKm) return null;
          if (threat.t > 0.52 && solved.hitT < 0.992 && hitAltKm < rule.minAltKm) return null;
          const holdScore =
            sid === 'iron-dome'
              ? impactFromBatKm * 1.35 + hitDistKm * 0.45 + Math.max(0, chaseDot) * 28
              : impactFromBatKm * 0.15 + hitDistKm * 0.1;
          return {
            sys,
            rule,
            solved,
            hitAltKm,
            hitDistKm,
            impactFromBatKm,
            chaseDot,
            readyToFire: false,
            scoreT: holdScore
          };
        }
        return null;
      }

      // Реальная оценка пригодности батареи BMC (чем меньше scoreT, тем лучше):
      // Для «Железного купола»: главный приоритет — батарея, прикрывающая сам город падения (малый impactFromBatKm),
      // короткий прямой перехват (hitDistKm) и встречный курс (chaseDot <= 0).
      const fireScore =
        sid === 'iron-dome'
          ? impactFromBatKm * 1.35 + hitDistKm * 0.45 + Math.max(0, chaseDot) * 28
          : solved.hitT * 100 + impactFromBatKm * 0.08 + Math.max(0, chaseDot) * 18;

      return {
        sys,
        rule,
        solved,
        hitAltKm,
        hitDistKm,
        impactFromBatKm,
        chaseDot,
        readyToFire: true,
        scoreT: fireScore
      };
    }

    // Выбор лучшей активной батареи ПВО системой BMC с реальным секторным распределением и балансировкой нагрузки!
    _selectBmcAssignment(threat, curPos = null) {
      // «Железный купол» — последний эшелон: после его промаха цель никому не передаётся и летит до земли
      if (threat.ironDomeMissed) return null;
      // 1. Фильтрация «пустых» пусков (открытая местность / море): «Железный купол» НЕ тратит ракеты на них!
      if (threat.openArea) {
        if (!threat.openAreaLogged && threat.t >= 0.12) {
          threat.openAreaLogged = true;
          if (this.scenarioRuntime) this.scenarioRuntime.savedOpenArea += 1;
          this._log(
            `ФИЛЬТР ЖК · ПРОПУСК [${threat.label}]`,
            `В ${threat.impactArea || 'открытую местность / море'} — БК сэкономлен`,
            '#64748b'
          );
        }
        return null;
      }

      // 2. Позднее обнаружение низковысотных БПЛА за радиогоризонтом
      if (threat.radarDelayT && threat.t < threat.radarDelayT) {
        return null;
      }
      if (threat.radarDelayT && !threat.radarRevealed) {
        threat.radarRevealed = true;
        this._log(
          `ВНЕЗАПНАЯ ЦЕЛЬ · РАДИОГОРИЗОНТ`,
          `Низковысотный ${threat.label} обнаружен радаром вблизи границы!`,
          '#00f5d4'
        );
      }

      const chain = this._getDefenseChainForThreat(threat.modelType);
      const pos = curPos || threat.currentPos || (threat.t > 0 ? this._threatPosAt(threat, Math.min(1, threat.t)) : null);
      const altNowKm = pos ? pos.y / window.KM_TO_UNITS : (threat.peakY || 0) / window.KM_TO_UNITS;
      const isDescending = threat.t > 0.52;
      const peakKm = (threat.peakY || 0) / window.KM_TO_UNITS;

      // Считаем текущую боевую загрузку каждой батареи (активные перехватчики + закреплённые цели)
      const loadBySys = {};
      for (const ic of this.interceptors) {
        if (ic.alive && ic.system) {
          loadBySys[ic.system.id] = (loadBySys[ic.system.id] || 0) + 1;
        }
      }
      for (const th of this.threats) {
        if (th.alive && th !== threat && th.assignedSystem) {
          loadBySys[th.assignedSystem.id] = (loadBySys[th.assignedSystem.id] || 0) + 1;
        }
      }

      for (const rule of chain) {
        if (isDescending && altNowKm < rule.minAltKm) continue;
        if (peakKm > 0 && peakKm < rule.minAltKm) continue;

        let candidates = this.systems.filter(
          (s) =>
            (s.typeId || s.id) === rule.id &&
            this.visibleLayers[s.id] &&
            (s.ammoRemaining === undefined || s.ammoRemaining > 0)
        );
        if (!candidates.length) continue;
        // Сектор: цель закреплена за своей батареей; соседняя берёт её, только если своей нет или кончился БК
        if (threat.sectorSystemId) {
          const own = candidates.find((s) => s.id === threat.sectorSystemId);
          if (own) candidates = [own];
        }

        const evals = [];
        for (const sys of candidates) {
          const ev = this._evaluateBatteryForThreat(threat, sys, rule, true);
          if (!ev) continue;
          const load = loadBySys[sys.id] || 0;
          // Балансировка нагрузки при залпе: если стоят 2–3 батареи ПВО, цели плавно распределяются между ними
          // (но далёкая батарея НЕ перехватывает цель над чужим городом, пока местная справляется!)
          const loadPenalty = rule.id === 'iron-dome' ? load * 4.2 : load * 12;
          ev.totalScore = ev.scoreT + loadPenalty;
          evals.push(ev);
        }
        if (!evals.length) continue;

        // Сортируем строго по стратегической пригодности + загрузке (а НЕ по тому, кто раньше мигнул readyToFire!)
        // Благодаря этому ЖК в Хайфе сбивает ракеты на Хайфу, ЖК в Нагарии — на Нагарию, ЖК в Кармиэле — на Кармиэль,
        // а при перегрузке одной батареи соседняя автоматически подхватывает часть залпа!
        evals.sort((a, b) => a.totalScore - b.totalScore);
        const top = evals[0];
        if (!top.readyToFire) {
          // Если лучшая батарея ещё ждёт окна пуска, но другая почти такая же близкая (разница ≤ 10 км) уже готова — отдаём ей
          const readyAlt = evals.find((e) => e.readyToFire && e.totalScore <= top.totalScore + 10);
          if (readyAlt) return readyAlt;
        }
        return top;
      }
      return null;
    }

    _logNoTarget(presetKey) {
      const now = performance.now();
      this._noTargetLogAt = this._noTargetLogAt || {};
      if (now - (this._noTargetLogAt[presetKey] || -1e9) < 1500) return; // залп не засыпает журнал повторами
      this._noTargetLogAt[presetKey] = now;
      const preset = window.THREAT_PRESETS && window.THREAT_PRESETS[presetKey];
      this._log(`НЕТ ЦЕЛИ [${preset ? preset.label : presetKey}]`, 'ПУ не стреляет, пока ей не указана цель', '#fbbf24');
    }

    // Конечный боекомплект — условие сценария. Пользователь стреляет сам или сценарий окончен — батареи снова полные,
    // иначе они молчали бы до сброса симуляции
    _refillAmmo() {
      for (let i = 0; i < this.systems.length; i++) this.systems[i].ammoRemaining = Infinity;
    }

    // Точечный пуск ракеты строго из конкретной пусковой установки по её ID (вкладка «ПУ угроз»)
    launchFromThreatLauncher(id) {
      const found = this._findThreatLauncherById(id);
      if (!found) return false;
      this.launchThreat(found.presetKey, 0, true, null, found.launcher);
      return true;
    }

    // Симуляция угроз в реальных километрах и реальных скоростях
    launchThreat(presetKey, jitterDeg = 0, focusOnLauncher = false, customRoute = null, forcedLauncher = null) {
      const preset = window.THREAT_PRESETS[presetKey];
      if (!preset) return;
      if (!customRoute && this._simFxOn()) this._refillAmmo(); // счёт ракет — только для пусков самого сценария

      // Если передана конкретная ПУ (кнопка «Пуск» в «ПУ угроз») — стреляем строго из неё; иначе выбираем случайную!
      const useFixed = !customRoute;
      // Стреляют только ПУ с назначенной целью (в трейлере маршруты свои)
      const armed = (list) => (this.trailerRunning ? list : list.filter((l) => l.targetLatLon));
      if (useFixed && !this.trailerRunning) {
        const all = forcedLauncher
          ? [forcedLauncher]
          : presetKey === 'rocket'
            ? this.mlrsLaunchers || []
            : (this.shahabLaunchers && this.shahabLaunchers[presetKey]) || (this.padLaunchers && this.padLaunchers[presetKey]) || [];
        if (all.length && !armed(all).length) {
          this._logNoTarget(presetKey);
          return;
        }
      }
      const mlrsList = useFixed && presetKey === 'rocket' ? armed(this.mlrsLaunchers || []) : [];
      const mlrsLauncher =
        useFixed && presetKey === 'rocket'
          ? forcedLauncher || (mlrsList.length ? mlrsList[Math.floor(Math.random() * mlrsList.length)] : null)
          : null;
      const shahabList = useFixed && this.shahabLaunchers ? armed(this.shahabLaunchers[presetKey] || []) : [];
      const shahabTel =
        useFixed && (presetKey === 'ballisticMid' || presetKey === 'ballisticSpace')
          ? forcedLauncher || (shahabList.length ? shahabList[Math.floor(Math.random() * shahabList.length)] : null)
          : null;
      const padList = useFixed && this.padLaunchers ? armed(this.padLaunchers[presetKey] || []) : [];
      const padLauncher =
        useFixed && (presetKey === 'drone' || presetKey === 'cruise')
          ? forcedLauncher || (padList.length ? padList[Math.floor(Math.random() * padList.length)] : null)
          : null;

      const fixedLauncher = mlrsLauncher || shahabTel || padLauncher;
      if (useFixed && !fixedLauncher && !this.trailerRunning) {
        this._log(
          `НЕТ ПУ [${preset.label}]`,
          'Поставьте ПУ этого типа на карте (+0) или нажмите «Загрузить шаблон»',
          '#fbbf24'
        );
        return;
      }
      const oLat = customRoute
        ? customRoute.originLatLon[0]
        : fixedLauncher
          ? fixedLauncher.lat
          : preset.originLatLon[0] + (Math.random() - 0.5) * jitterDeg;
      const oLon = customRoute
        ? customRoute.originLatLon[1]
        : fixedLauncher
          ? fixedLauncher.lon
          : preset.originLatLon[1] + (Math.random() - 0.5) * jitterDeg;
      // Точки прицеливания: если задан маршрут сценария или персональная цель ПУ — бьём точно в неё, иначе в Гуш-Дан!
      const isBallisticThreat = preset.modelType === 'ghadr' || preset.modelType === 'ballistic' || preset.modelType === 'rocket';
      const spreadIdx = this.threats.filter((th) => th.alive && th.modelType === preset.modelType).length;
      const spreadSign = spreadIdx % 2 === 0 ? 1 : -1;
      const spreadRing = Math.ceil(spreadIdx / 2);
      const hasCustomTarget = !!(customRoute || (fixedLauncher && fixedLauncher.targetLatLon));
      let tLat = customRoute
        ? customRoute.targetLatLon[0] + (Math.random() - 0.5) * 0.025
        : fixedLauncher && fixedLauncher.targetLatLon
          ? fixedLauncher.targetLatLon[0] + (Math.random() - 0.5) * 0.035
          : isBallisticThreat
            ? 32.075 + (Math.random() - 0.5) * 0.085
            : preset.targetLatLon[0] + (Math.random() - 0.5) * 0.08;
      let tLon = customRoute
        ? customRoute.targetLatLon[1] + (Math.random() - 0.5) * 0.025
        : fixedLauncher && fixedLauncher.targetLatLon
          ? fixedLauncher.targetLatLon[1] + (Math.random() - 0.5) * 0.035
          : isBallisticThreat
            ? 34.815 + (Math.random() - 0.5) * 0.055
            : preset.targetLatLon[1] + (Math.random() - 0.5) * 0.055;
      let impactAreaLabel = customRoute
        ? customRoute.targetName || this._guessLocationName(tLat, tLon)
        : fixedLauncher && fixedLauncher.targetLatLon
          ? fixedLauncher.targetName || `${tLat.toFixed(2)}°N, ${tLon.toFixed(2)}°E`
          : 'Район Тель-Авива (Гуш-Дан)';

      if (shahabTel && shahabTel.root && shahabTel.rig) {
        shahabTel.root.updateMatrixWorld(true);
        shahabTel.launchPos = shahabTel.rig.localToWorld(new THREE.Vector3(0, window.Shahab3Model.launchY(presetKey), -4.45));
        shahabTel.basePadPos = shahabTel.rig.localToWorld(new THREE.Vector3(0, 0, -4.45));
      }
      if (padLauncher && padLauncher.root && padLauncher.rig && padLauncher.launchLocal) {
        window.FlyerModels.settle(this, padLauncher);
        padLauncher.root.updateMatrixWorld(true);
        padLauncher.launchPos = padLauncher.rig.localToWorld(padLauncher.launchLocal.clone());
        padLauncher.nozzlePos = padLauncher.rig.localToWorld(window.FlyerModels.nozzleLocal(padLauncher.kind));
      }
      const mlrsSpawn = mlrsLauncher ? this._getNextMlrsMuzzlePos(mlrsLauncher) : null;
      const originXZ = mlrsLauncher
        ? { x: mlrsSpawn.x, z: mlrsSpawn.z }
        : shahabTel
          ? { x: shahabTel.launchPos.x, z: shahabTel.launchPos.z }
          : padLauncher
            ? { x: padLauncher.launchPos.x, z: padLauncher.launchPos.z }
            : window.latLonToXZ(oLat, oLon);
      const rawOriginY = mlrsLauncher
        ? mlrsSpawn.y
        : shahabTel
          ? shahabTel.launchPos.y
          : padLauncher
            ? padLauncher.launchPos.y
            : 0;
      const originY = Math.max(rawOriginY, this.getTerrainY(originXZ.x, originXZ.z) + 0.002);
      let targetXZ = window.latLonToXZ(tLat, tLon);

      // Жёсткое соблюдение реальной максимальной дальности оружия (например, РСЗО не может улететь дальше 70 км!)
      const rawDistKm = Math.hypot(targetXZ.x - originXZ.x, targetXZ.z - originXZ.z) / window.KM_TO_UNITS;
      const maxWeaponRangeKm = preset.maxRangeKm || 2500;
      if (rawDistKm > maxWeaponRangeKm) {
        const scale = (maxWeaponRangeKm * 0.96) / rawDistKm;
        targetXZ = {
          x: originXZ.x + (targetXZ.x - originXZ.x) * scale,
          z: originXZ.z + (targetXZ.z - originXZ.z) * scale
        };
        const clampedLL = window.xzToLatLon(targetXZ.x, targetXZ.z);
        tLat = clampedLL.lat;
        tLon = clampedLL.lon;
        impactAreaLabel = this._guessLocationName(tLat, tLon);
      }

      if (mlrsLauncher) {
        this._spawnLaunchFX(mlrsSpawn, mlrsLauncher.launchDir, 'rocket', mlrsLauncher.root);
        if (focusOnLauncher && this.autoFlyToLauncher) {
          this._focusOnLauncher(mlrsLauncher, true);
        }
        this._playMlrsLaunchSound(mlrsSpawn);
      } else if (shahabTel) {
        window.Shahab3Model.release(shahabTel); // со стола уходит сама ракета, её место до конца полёта пусто
        this._spawnBallisticLaunchFX(shahabTel.basePadPos, shahabTel.root);
        if (focusOnLauncher && this.autoFlyToLauncher) {
          this._focusOnLauncher(shahabTel, true);
        }
        this._playBallisticIgnitionSound(shahabTel.basePadPos);
      } else if (padLauncher) {
const flash0 = this.particles.length;
        this._spawnLaunchFX(padLauncher.nozzlePos || padLauncher.launchPos, padLauncher.launchDir, padLauncher.kind === 'cruise' ? 'padTruck' : null, padLauncher.root);
        // Вспышка по размеру ускорителя. Земля её не режет: сопло в паре метров над картой, и большой круг обрывался бы прямой линией
        const flashK = padLauncher.kind === 'cruise' ? 0.55 : 0.32;
        for (const f of this.particles.slice(flash0)) {
          f.startScale *= flashK; f.endScale *= flashK; f.vel.multiplyScalar(flashK);
          f.sprite.scale.setScalar(f.startScale); f.sprite.material.depthTest = false;
        }
        if (focusOnLauncher && this.autoFlyToLauncher) {
          this._focusOnLauncher(padLauncher, true);
        }
        this._playMlrsLaunchSound(padLauncher.launchPos);
      }

      // Реальная 3D-длина дуги полёта в километрах и строго физическая высота дуги:
      // при меньшей дальности высота дуги линейно уменьшается (никогда не растягивается вверх, строго H <= R / 4)!
      const distUnits = Math.hypot(targetXZ.x - originXZ.x, targetXZ.z - originXZ.z);
      const distKm = Math.max(1, distUnits / window.KM_TO_UNITS);
      const refKm = preset.refRangeKm || distKm;
      const effectivePeakKm =
        customRoute && Number.isFinite(customRoute.peakHeightKmOverride)
          ? customRoute.peakHeightKmOverride
          : preset.modelType === 'rocket'
            ? // РСЗО: H/D ≈ 0,30 (угол старта ~50°, tg = 4H/D); на коротких пусках плавно от 0,14 (2 км) до 0,30 (10 км), без ступеньки
              distKm < 10
              ? distKm * (0.14 + 0.16 * (((x) => x * x * (3 - 2 * x))(Math.max(0, Math.min(1, (distKm - 2) / 8)))))
              : Math.min(distKm * 0.34, preset.peakHeightKm * Math.min(1.0, distKm / Math.max(1, refKm)))
          : distKm <= 10
            ? Math.min(0.2, preset.peakHeightKm)
            : preset.isCruise
              ? Math.min(preset.peakHeightKm, distKm * 0.18)
              : Math.min(
                  distKm * 0.25,
                  preset.peakHeightKm * Math.min(1.0, distKm / Math.max(1, refKm))
                );
      // Пространственное разделение целей (анти-стакинг): БПЛА, крылатые и ракеты летят эшелонированным строем и никогда не сливаются!
      const sepSpeedMult = spreadIdx > 0 ? 1 + ((spreadIdx % 5) - 2) * 0.025 : 1;
      const effectiveSpeedKmS =
        (customRoute && Number.isFinite(customRoute.speedKmSOverride)
          ? customRoute.speedKmSOverride
          : preset.speedKmS) * sepSpeedMult;
      const arcFactor = preset.isCruise ? 1.02 : Math.hypot(1, (2 * effectivePeakKm) / distKm);
      const realDurationSec = (distKm * arcFactor) / effectiveSpeedKmS;

      // Заполняем назначение чуть ниже, когда объект threat уже собран с origin/target!

      const lineMat = new THREE.LineBasicMaterial({
        color: preset.colorHex,
        transparent: true,
        opacity: 0.92,
        depthWrite: false
      });
      const lineGeo = new THREE.BufferGeometry();
      const line = new THREE.Line(lineGeo, lineMat);
      line.frustumCulled = false; // Фикс: шлейф ВСЕГДА виден при включении, даже если точка старта вышла за кадр!
      line.renderOrder = 19;
      this.trailsGroup.add(line);

      const mesh = this._createVehicleMesh(preset.modelType || 'rocket', preset.colorHex);
      mesh.visible = false; // На общей карте цель показывается точкой; 3D-модель включается при выборе/приближении
      this.simGroup.add(mesh);

      const dotGeo = new THREE.BufferGeometry();
      dotGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
      const dotMat = new THREE.PointsMaterial({ map: dotMap(), alphaTest: 0.35, transparent: true,
        color: 0xe2e8f0,
        size: 4.5,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0.88,
        depthWrite: false
      });
      const dot = new THREE.Points(dotGeo, dotMat);
      dot.renderOrder = 22;
      this.simGroup.add(dot);

      // Реалистичный огонёк реактивного двигателя (виден издалека в режиме без искусственных точек, как в реальной жизни!)
      const flareMat = new THREE.SpriteMaterial({
        map: this.glowTex,
        color: preset.modelType === 'uav' ? 0xff9f43 : 0xffe082,
        transparent: true,
        opacity: preset.modelType === 'uav' ? 0.35 : 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const flare = new THREE.Sprite(flareMat);
      flare.renderOrder = 21;
      flare.visible = false;
      this.simGroup.add(flare);

      const tag = makeLabelSprite(`${preset.label} · ${preset.speedLabel}`, preset.color);
      this.simGroup.add(tag);

      const threatBoostMap = {
        uav: 4.0,
        rocket: 5.0,
        cruise: 12.0,
        ghadr: 55.0,
        ballistic: 55.0
      };
      const threatBoostSec = preset.boostSec || threatBoostMap[preset.modelType] || 6.0;

      const targetGroundY = this.getTerrainY(targetXZ.x, targetXZ.z);
      const rawPeakY = effectivePeakKm * window.KM_TO_UNITS * (1 + spreadSign * Math.min(0.14, spreadRing * 0.032));
      // Физический запрет пуска «вниз» с горы: высота дуги над линией (origin -> target) гарантирует
      // положительный угол возвышения при старте (dy/dt > 0) даже при стрельбе сверху вниз с Хермона или Кармиэля!
      const minUpwardArcY = preset.isCruise
        ? rawPeakY
        : Math.max(rawPeakY, Math.max(0, originY - targetGroundY) * 0.38 + distUnits * 0.09);

      const threat = {
        id: Math.random().toString(36).slice(2, 9),
        label: preset.label,
        modelType: preset.modelType,
        speedLabel: preset.speedLabel,
        maxSpeedKmS: preset.speedKmS,
        currentSpeedKmS: preset.speedKmS * 0.06,
        boostSec: threatBoostSec,
        launchTriggerT: preset.launchTriggerT || 0.04,
        elapsedSim: 0,
        color: preset.color,
        colorHex: preset.colorHex,
        impactArea: impactAreaLabel,
        impactCoords: `${tLat.toFixed(2)}°N, ${tLon.toFixed(2)}°E`,
        currentAltKm: originY / window.KM_TO_UNITS,
        origin: { x: originXZ.x, y: originY, z: originXZ.z },
        target: { x: targetXZ.x, y: targetGroundY, z: targetXZ.z },
        peakY: minUpwardArcY,
        // Строго физическая траектория: неуправляемые ракеты РСЗО, «Гадр» и «Шахаб-3» летят ТОЛЬКО в вертикальной баллистической плоскости (lateralArc = 0), без боковых маневров!
        lateralArc: isBallisticThreat
          ? 0
          : customRoute && Number.isFinite(customRoute.doglegAmp)
            ? customRoute.doglegAmp
            : spreadSign * Math.min(1.6, spreadRing * 0.45),
        doglegFreq: customRoute && Number.isFinite(customRoute.doglegFreq) ? customRoute.doglegFreq : 1,
        openArea: !!(customRoute && customRoute.openArea),
        radarDelayT: customRoute && Number.isFinite(customRoute.radarDelayT) ? customRoute.radarDelayT : 0,
        isCruise: !!preset.isCruise,
        t: customRoute && Number.isFinite(customRoute.initialT) ? customRoute.initialT : 0,
        durationSec: realDurationSec,
        primarySystemId: preset.systemId,
        assignedSystem: null,
        assignedRule: null,
        lastBmcCheckSim: -1,
        interceptT: 1.05,
        interceptorLaunched: false,
        launcherId: fixedLauncher ? fixedLauncher.id : null, // с какой ПУ пущена: карточка ПУ показывает свои ракеты
        ironDomeMissed: false, // «Железный купол» уже отработал и промахнулся: цель летит до земли, повторного пуска нет
        alive: true,
        pts: mlrsLauncher
          ? [new THREE.Vector3(mlrsLauncher.basePos.x, mlrsLauncher.basePos.y, mlrsLauncher.basePos.z), mlrsSpawn.clone()]
          : shahabTel
            ? [shahabTel.basePadPos.clone(), shahabTel.launchPos.clone()]
            : [new THREE.Vector3(originXZ.x, originY, originXZ.z)],
        line,
        mesh,
        dot,
        flare,
        tag,
        dropLine: null,
        impactMarker: null,
        reentryWake:
          preset.modelType === 'ghadr' || preset.modelType === 'ballistic'
            ? this._createReentryWake(preset.modelType)
            : null
      };

      // Инициализируем позицию цели (важно для «Горячего старта» initialT > 0!)
      if (threat.t > 0) {
        threat.elapsedSim = threat.t * realDurationSec;
        const startPos = this._threatPosAt(threat, threat.t);
        threat.currentPos = startPos;
        threat.currentSpeedKmS = effectiveSpeedKmS * 0.92;
        threat.pts = [startPos.clone()];
        if (threat.modelType === 'ballistic' || threat.modelType === 'ghadr') {
          threat.stageSeparated = true;
          if (threat.mesh.userData && threat.mesh.userData.boosterGroup) {
            threat.mesh.remove(threat.mesh.userData.boosterGroup);
          }
          if (threat.mesh.userData && threat.mesh.userData.plumeGroup) {
            threat.mesh.userData.plumeGroup.visible = false;
          }
        }
      }

      // Сразу оцениваем лучшую батарею ПВО с учётом реальной геометрии (Хайфа vs Тель-Авив, запрет погони вдогон)
      const initialBmc = this._selectBmcAssignment(threat);
      threat.assignedSystem = initialBmc ? initialBmc.sys : null;
      threat.assignedRule = initialBmc ? initialBmc.rule : null;
      threat.interceptT = initialBmc && initialBmc.solved ? initialBmc.solved.hitT : threat.assignedSystem ? 0.65 : 1.05;
      const assignedSystem = threat.assignedSystem;

      this.threats.push(threat);
      if (shahabTel) shahabTel.flight = threat;
      if (padLauncher && padLauncher.parked && !(threat.t > 0)) window.FlyerModels.launch(padLauncher, threat); // сходит с направляющих
      this.stats.launched += 1;
      this._emitStats();
      this._emitThreats();

      this._log(
        `Цель: ${preset.label} (${preset.speedLabel})`,
        assignedSystem
          ? `Дистанция ${Math.round(distKm)} км → ${assignedSystem.name}`
          : 'НЕТ АКТИВНОГО ЭШЕЛОНА!',
        assignedSystem ? assignedSystem.color : '#ef4444'
      );
    }

    launchThreatBurst(presetKey, count = 1, jitterDeg = 0.45, focusOnLauncher = false) {
      const total = Math.max(1, Math.min(25, Math.round(Number(count) || 1)));
      if (total === 1) {
        this.launchThreat(presetKey, jitterDeg, focusOnLauncher);
        return;
      }
      const stepMs = 140;
      for (let i = 0; i < total; i++) {
        const delay = i * stepMs;
        if (delay === 0) {
          this.launchThreat(presetKey, jitterDeg, focusOnLauncher);
        } else {
          const timerId = setTimeout(() => {
            this._pendingLaunchTimers = this._pendingLaunchTimers.filter((id) => id !== timerId);
            this.launchThreat(presetKey, jitterDeg, false);
          }, delay);
          this._pendingLaunchTimers.push(timerId);
        }
      }
    }

    // Планировщик событий по симуляционному времени (работает синхронно на 1×, 10×, 50×, 100× и ставится на паузу!)
    _scheduleSimEvent(delaySimSec, fn) {
      if (!this._simSchedule) this._simSchedule = [];
      if (delaySimSec <= 0) {
        fn();
      } else {
        this._simSchedule.push({ remainingSim: delaySimSec, fn });
      }
    }

    // Загрузка стандартного шаблона (4 батареи ПВО в Тель-Авиве аккуратной дугой + 5 базовых ПУ угроз) по кнопке пользователя
    loadDefaultTemplate() {
      // ПУ шаблона сразу готовы: цель назначена явно
      const aim = (l) => {
        const pr = l && window.THREAT_PRESETS[l.kind];
        if (pr) this._aimLauncherAt(l, pr.targetLatLon[0], pr.targetLatLon[1]);
      };
      // 1. Стандартные 4 эшелона ПВО в Тель-Авиве (разнесены дугой, не накладываются друг на друга!)
      this._setupScenarioBatteries([
        { typeId: 'iron-dome', lat: 32.0849, lon: 34.7805, locationLabel: 'Тель-Авив' },
        { typeId: 'davids-sling', lat: 32.0851, lon: 34.78085, locationLabel: 'Тель-Авив' },
        { typeId: 'arrow-2', lat: 32.0851, lon: 34.78115, locationLabel: 'Тель-Авив' },
        { typeId: 'arrow-3', lat: 32.0849, lon: 34.7815, locationLabel: 'Тель-Авив' }
      ]);

      // 2. Если базовые ПУ угроз ещё не стоят — добавляем по одной стандартной ПУ каждого из 5 типов
      const presets = window.THREAT_PRESETS || {};
      if (!this.mlrsLaunchers || this.mlrsLaunchers.length === 0) {
        if (presets.rocket) aim(this._createMlrsLauncherAt(presets.rocket.originLatLon[0], presets.rocket.originLatLon[1]));
      }
      ['ballisticMid', 'ballisticSpace'].forEach((k) => {
        if (!this.shahabLaunchers[k] || this.shahabLaunchers[k].length === 0) {
          if (presets[k]) aim(this._createShahabLauncherAt(k, presets[k].originLatLon[0], presets[k].originLatLon[1]));
        }
      });
      ['drone', 'cruise'].forEach((k) => {
        if (!this.padLaunchers[k] || this.padLaunchers[k].length === 0) {
          if (presets[k]) aim(this._createPadLauncherAt(k, presets[k].originLatLon[0], presets[k].originLatLon[1]));
        }
      });

      this._log(
        'ШАБЛОН ЗАГРУЖЕН',
        'Развёрнуты 4 батареи ПВО (Тель-Авив) и 5 базовых ПУ угроз',
        '#38bdf8'
      );
      if (this.callbacks.onThreatLaunchersChange) {
        this.callbacks.onThreatLaunchersChange(this._getThreatLauncherCounts(), this.getAllThreatLaunchers());
      }
    }

    // Развёртывание точной группировки батарей ПВО под конкретный боевой сценарий
    _setupScenarioBatteries(specs) {
      // Удаляем текущие батареи без лишнего спама в журнал
      while (this.systems.length > 0) {
        const s = this.systems[0];
        const id = s.id;
        this.systems.splice(0, 1);
        delete this.visibleLayers[id];
        const dome = this.domeObjects[id];
        if (dome) {
          this.scene.remove(dome.group);
          this.domeLabels = this.domeLabels.filter((l) => l !== dome.label);
          delete this.domeObjects[id];
        }
        const bat = this.batteryObjects[id];
        if (bat) {
          this.batteryGroup.remove(bat);
          delete this.batteryObjects[id];
        }
        const mk = this.batteryMarkers[id];
        if (mk) {
          this.batteryMarkersGroup.remove(mk.group);
          delete this.batteryMarkers[id];
        }
      }

      specs.forEach((sp, i) => {
        const template = window.DEFENSE_SYSTEMS.find((s) => s.id === sp.typeId);
        if (!template) return;
        this.customBatteryCounter += 1;
        const locName = sp.locationLabel || this._guessLocationName(sp.lat, sp.lon);
        const id = `${sp.typeId}-sc${this.customBatteryCounter}`;
        const centerXZ = window.latLonToXZ(sp.lat, sp.lon);
        const newSys = {
          ...template,
          id,
          typeId: sp.typeId,
          isCustom: i >= 4,
          locationLabel: locName,
          name: `${template.name} · ${locName}`,
          centerLatLon: [sp.lat, sp.lon],
          centerXZ,
          ammoRemaining: Number.isFinite(sp.ammo) ? sp.ammo : Infinity
        };
        this.systems.push(newSys);
        this.visibleLayers[id] = sp.enabled !== false;
        this._createDomeForSystem(newSys);
        this._createBatteryUnit(newSys, centerXZ.x, centerXZ.z, true);
        this._createBatteryMarker(newSys);
      });

      this.selectedSystemId = this.systems[0] ? this.systems[0].id : null;
      this._updateDomeHighlight();
      this._syncBasePadVisibility();
      if (this.callbacks.onSystemsChange) {
        this.callbacks.onSystemsChange([...this.systems]);
      }
    }

    // Инициализация трекинга активного сценария (прогресс, Hot Start, Auto Time-Warp и финальный дебрифинг AAR)
    _initScenarioRuntime(id, name, totalThreats, useAutoWarp = true) {
      this.scenarioRuntime = {
        id,
        name,
        totalThreats,
        resolvedThreats: 0,
        intercepted: 0,
        cityHits: 0,
        savedOpenArea: 0,
        minInterceptAltKm: Infinity,
        useAutoWarp,
        warpedDown: false,
        completed: false
      };
      if (useAutoWarp) {
        this.setTimeScale(5);
        if (this.callbacks.onTimeScaleAuto) this.callbacks.onTimeScaleAuto(5);
      }
      if (this.callbacks.onScenarioState) {
        this.callbacks.onScenarioState({
          active: true,
          id,
          name,
          progress: 0,
          remaining: totalThreats,
          total: totalThreats
        });
      }
    }

    // Сценарий 1: «Синхронный удар» (Апрель 2024) — Горячий старт (60–90 с до первого перехвата!) + Auto Time-Warp!
    launchScenarioSyncStrike() {
      this.clearSimulation();
      this._setupScenarioBatteries([
        { typeId: 'arrow-3', lat: 31.92, lon: 34.74, locationLabel: 'Центр (Пальмахим)', ammo: 8 },
        { typeId: 'arrow-3', lat: 31.21, lon: 35.01, locationLabel: 'Негев (Неватим)', ammo: 8 },
        { typeId: 'davids-sling', lat: 31.88, lon: 35.28, locationLabel: 'Восток (Иордан. долина)', ammo: 10 },
        { typeId: 'davids-sling', lat: 32.12, lon: 34.96, locationLabel: 'Центр', ammo: 10 },
        { typeId: 'iron-dome', lat: 32.085, lon: 34.781, locationLabel: 'Тель-Авив', ammo: 16 },
        { typeId: 'iron-dome', lat: 31.78, lon: 35.22, locationLabel: 'Иерусалим', ammo: 16 },
        { typeId: 'iron-dome', lat: 31.24, lon: 34.88, locationLabel: 'Беэр-Шева / Неватим', ammo: 16 }
      ]);

      this.scenarioConfig = {
        name: 'Синхронный удар (Апрель 2024)',
        arrow3MinAltKm: 100,
        arrow3FirstForGhadr: true,
        noUavForDavidsSling: true
      };
      this._initScenarioRuntime('sync-april-2024', 'Синхронный удар (Апрель 2024)', 32, true);

      // Фаза 1 камеры: широкий план Иран → Израиль (до 450 км по высоте)
      const wideFocus = window.latLonToXZ(32.5, 40.2);
      this.unfollowThreat();
      this.targetCam = { targetX: wideFocus.x, targetY: 32, targetZ: wideFocus.z, distance: 390, pitch: 0.30, yaw: 0.06 };

      // Горячий старт: все 3 волны уже в пути и сходятся в зоне ПВО через ~60–110 с чистого экшена!
      // 14 БПЛА подходят к ближнему рубежу (initialT ~ 0.84–0.88)
      for (let i = 0; i < 14; i++) {
        this._scheduleSimEvent(i * 1.2, () => {
          this.launchThreat('drone', 0, false, {
            originLatLon: [32.1 + (Math.random() - 0.5) * 0.5, 37.8 + (Math.random() - 0.5) * 0.25],
            ...scenarioAim(i % 3 === 0 ? 'nevatim' : i % 3 === 1 ? 'jerusalem' : 'gushDan'),
            peakHeightKmOverride: 0.55 + Math.random() * 0.35,
            initialT: 0.83 + Math.random() * 0.05
          });
        });
      }

      // 6 крылатых ракет на сверхмалой высоте с 1–2 сменами курса (initialT ~ 0.70–0.76)
      for (let i = 0; i < 6; i++) {
        this._scheduleSimEvent(2 + i * 2.5, () => {
          const sign = i % 2 === 0 ? 1 : -1;
          this.launchThreat('cruise', 0, false, {
            originLatLon: [32.3 + (Math.random() - 0.5) * 0.7, 39.8 + (Math.random() - 0.5) * 0.4],
            targetLatLon: [31.92 + (Math.random() - 0.5) * 0.4, 34.92 + (Math.random() - 0.5) * 0.2],
            targetName: 'Центр Израиля',
            peakHeightKmOverride: 0.45 + Math.random() * 0.3,
            doglegAmp: sign * (10 + Math.random() * 12),
            doglegFreq: i % 3 === 0 ? 2 : 1,
            initialT: 0.70 + Math.random() * 0.05
          });
        });
      }

      // 7 «Гадр» и 5 «Шахаб-3» с востока (уже прошли апогей ~250–300 км, падают в зону Хец-3 >100 км!)
      for (let i = 0; i < 7; i++) {
        this._scheduleSimEvent(4 + i * 3.5, () => {
          this.launchThreat('ballisticMid', 0, false, {
            originLatLon: [33.6 + (Math.random() - 0.5) * 1.4, 49.7 + (Math.random() - 0.5) * 1.1],
            ...scenarioAim(i % 2 === 0 ? 'nevatim' : 'gushDan'),
            peakHeightKmOverride: 185,
            initialT: 0.56 + Math.random() * 0.04
          });
        });
      }
      for (let i = 0; i < 5; i++) {
        this._scheduleSimEvent(6 + i * 4.0, () => {
          this.launchThreat('ballisticSpace', 0, false, {
            originLatLon: [34.4 + (Math.random() - 0.5) * 1.6, 50.6 + (Math.random() - 0.5) * 1.1],
            ...scenarioAim(i % 2 === 0 ? 'nevatim' : 'gushDan'),
            initialT: 0.52 + Math.random() * 0.04
          });
        });
      }

      // Фаза 2 камеры: плавный наезд на восточные подступы к Израилю (300–400 км × 0–200 км)
      this._scheduleSimEvent(35, () => {
        if (!this.focusedThreatId) {
          const eastApproach = window.latLonToXZ(31.95, 36.15);
          this.targetCam = { targetX: eastApproach.x, targetY: 22, targetZ: eastApproach.z, distance: 155, pitch: 0.28, yaw: 0.14 };
        }
      });

      this._log(
        'СЦЕНАРИЙ 1 · СИНХРОННЫЙ УДАР (ГОРЯЧИЙ СТАРТ)',
        '32 цели уже на подлёте! Хец-3 >100 км, Праща без БПЛА, ЖК закрывает рой дронов.',
        '#a78bfa'
      );
    }

    // Сценарий 2: «Баллистическая перегрузка» (Октябрь 2024) — Горячий старт + веер из 3 точек Ирана + Handoff!
    launchScenarioBallisticOverload() {
      this.clearSimulation();
      this._setupScenarioBatteries([
        { typeId: 'arrow-3', lat: 32.02, lon: 34.82, locationLabel: 'Центр', ammo: 5 },
        { typeId: 'arrow-3', lat: 31.22, lon: 34.96, locationLabel: 'Негев (Юг)', ammo: 5 },
        { typeId: 'davids-sling', lat: 32.06, lon: 34.84, locationLabel: 'Центр / Побережье', ammo: 18 },
        { typeId: 'arrow-2', lat: 31.88, lon: 34.88, locationLabel: 'Центр', enabled: false },
        { typeId: 'iron-dome', lat: 32.085, lon: 34.781, locationLabel: 'Тель-Авив', enabled: false }
      ]);

      this.scenarioConfig = {
        name: 'Баллистическая перегрузка (Октябрь 2024)',
        arrow3MinAltKm: 100,
        arrow3FirstForGhadr: true,
        noUavForDavidsSling: false
      };
      this._initScenarioRuntime('ballistic-oct-2024', 'Баллистическая перегрузка (Октябрь 2024)', 22, true);

      // Фокус на зоне экзоатмосферного перехвата (последние 500–600 км, 0–250 км по высоте)
      const exoZone = window.latLonToXZ(32.15, 37.2);
      this.unfollowThreat();
      this.targetCam = { targetX: exoZone.x, targetY: 28, targetZ: exoZone.z, distance: 215, pitch: 0.26, yaw: 0.12 };

      const iranPads = [
        [35.1, 49.8],
        [33.8, 50.6],
        [32.4, 49.9]
      ];

      // Волна 1: 10 Шахаб-3 (уже прошли апогей — горячий старт!)
      let t1 = 0;
      for (let i = 0; i < 10; i++) {
        const pad = iranPads[i % iranPads.length];
        this._scheduleSimEvent(t1, () => {
          this.launchThreat('ballisticSpace', 0, false, {
            originLatLon: [pad[0] + (Math.random() - 0.5) * 0.25, pad[1] + (Math.random() - 0.5) * 0.25],
            ...scenarioAim(i % 2 === 0 ? 'gushDan' : 'nevatimSouth'),
            initialT: 0.50 + Math.random() * 0.04
          });
        });
        t1 += 3 + Math.random() * 2;
      }

      // Волна 2: 12 Гадр догоняют первую волну на спуске!
      let t2 = 28;
      for (let i = 0; i < 12; i++) {
        const pad = iranPads[(i + 1) % iranPads.length];
        this._scheduleSimEvent(t2, () => {
          this.launchThreat('ballisticMid', 0, false, {
            originLatLon: [pad[0] + (Math.random() - 0.5) * 0.25, pad[1] + (Math.random() - 0.5) * 0.25],
            ...scenarioAim(i % 2 === 0 ? 'gushDan' : 'nevatimSouth'),
            peakHeightKmOverride: 215,
            speedKmSOverride: 3.45,
            initialT: 0.48 + Math.random() * 0.04
          });
        });
        t2 += 2 + Math.random();
      }

      this._log(
        'СЦЕНАРИЙ 2 · БАЛЛИСТИЧЕСКАЯ ПЕРЕГРУЗКА (ГОРЯЧИЙ СТАРТ)',
        '22 баллистические цели веером из 3 точек Ирана. У Хец-3 лимит 10 ракет → экстренный Handoff на Пращу Давида!',
        '#fb7185'
      );
    }

    // Сценарий 3: «Два фронта одновременно» (Осень 2024) — Горячий старт!
    launchScenarioTwoFronts() {
      this.clearSimulation();
      this._setupScenarioBatteries([
        { typeId: 'iron-dome', lat: 32.794, lon: 34.989, locationLabel: 'Хайфа (Север)', ammo: 18 },
        { typeId: 'iron-dome', lat: 32.919, lon: 35.296, locationLabel: 'Кармиэль (Галилея)', ammo: 18 },
        { typeId: 'davids-sling', lat: 32.10, lon: 34.92, locationLabel: 'Центр', ammo: 10 },
        { typeId: 'arrow-3', lat: 31.78, lon: 34.86, locationLabel: 'Центр / Юг', ammo: 8 }
      ]);

      this.scenarioConfig = {
        name: 'Два фронта одновременно (Осень 2024)',
        arrow3MinAltKm: 100,
        arrow3FirstForGhadr: true,
        noUavForDavidsSling: false
      };
      this._initScenarioRuntime('two-fronts-2024', 'Два фронта одновременно (Осень 2024)', 39, true);

      const midView = window.latLonToXZ(32.45, 35.55);
      this.unfollowThreat();
      this.targetCam = { targetX: midView.x, targetY: 22, targetZ: midView.z, distance: 155, pitch: 0.34, yaw: 0.10 };

      // Дальний фронт уже на подлёте (Горячий старт!)
      for (let i = 0; i < 4; i++) {
        this._scheduleSimEvent(i * 3, () => {
          this.launchThreat('ballisticMid', 0, false, {
            originLatLon: [33.5 + (Math.random() - 0.5) * 1.2, 49.5 + (Math.random() - 0.5) * 1.0],
            targetLatLon: [32.08 + (Math.random() - 0.5) * 0.12, 34.82 + (Math.random() - 0.5) * 0.08],
            targetName: 'Гуш-Дан',
            peakHeightKmOverride: 165,
            initialT: 0.54
          });
        });
      }
      for (let i = 0; i < 2; i++) {
        this._scheduleSimEvent(4 + i * 5, () => {
          this.launchThreat('ballisticSpace', 0, false, {
            originLatLon: [34.5 + (Math.random() - 0.5) * 1.0, 50.6 + (Math.random() - 0.5) * 0.9],
            targetLatLon: [32.08 + (Math.random() - 0.5) * 0.12, 34.82 + (Math.random() - 0.5) * 0.08],
            targetName: 'Гуш-Дан',
            initialT: 0.50
          });
        });
      }
      for (let i = 0; i < 4; i++) {
        this._scheduleSimEvent(i * 4, () => {
          this.launchThreat('cruise', 0, false, {
            originLatLon: [32.6 + (Math.random() - 0.5) * 0.9, 39.2 + (Math.random() - 0.5) * 0.8],
            targetLatLon: [32.08 + (Math.random() - 0.5) * 0.15, 34.82 + (Math.random() - 0.5) * 0.10],
            targetName: 'Центр Израиля',
            peakHeightKmOverride: 0.4 + Math.random() * 0.25, // крылатая идёт низко, а не на 10 км
            initialT: 0.68
          });
        });
      }

      const northCities = [
        { name: 'Хайфа', lat: 32.794, lon: 34.989 },
        { name: 'Нагария', lat: 33.008, lon: 35.098 },
        { name: 'Акко', lat: 32.928, lon: 35.082 },
        { name: 'Кармиэль', lat: 32.919, lon: 35.296 },
        { name: 'Цфат', lat: 32.965, lon: 35.496 }
      ];
      const openAreas = [
        { name: 'Средиземное море', lat: 32.95, lon: 34.82 },
        { name: 'Средиземное море', lat: 32.85, lon: 34.80 },
        { name: 'Открытая местность (Галилея)', lat: 32.88, lon: 35.41 },
        { name: 'Открытая местность (Голаны)', lat: 33.02, lon: 35.64 }
      ];

      // Северный фронт стартует через 25 с симуляции прямо в разгар подлёта дальних ракет!
      const northStartSim = 25;
      for (let i = 0; i < 25; i++) {
        const isOpen = i % 2 === 1 && i < 22;
        this._scheduleSimEvent(northStartSim + i * 1.4, () => {
          const originLL = [33.14 + Math.random() * 0.18, 35.16 + Math.random() * 0.36];
          const dest = isOpen
            ? openAreas[Math.floor(Math.random() * openAreas.length)]
            : northCities[Math.floor(Math.random() * northCities.length)];
          this.launchThreat('rocket', 0, false, {
            originLatLon: originLL,
            targetLatLon: [dest.lat, dest.lon],
            targetName: dest.name,
            openArea: isOpen
          });
        });
      }

      for (let i = 0; i < 4; i++) {
        this._scheduleSimEvent(northStartSim + 6 + i * 6, () => {
          const dest = northCities[i % northCities.length];
          this.launchThreat('drone', 0, false, {
            originLatLon: [33.18 + Math.random() * 0.14, 35.20 + Math.random() * 0.32],
            targetLatLon: [dest.lat, dest.lon],
            targetName: dest.name,
            peakHeightKmOverride: 0.28,
            radarDelayT: 0.52,
            initialT: 0.28
          });
        });
      }

      this._log(
        'СЦЕНАРИЙ 3 · ДВА ФРОНТА ОДНОВРЕМЕННО (ГОРЯЧИЙ СТАРТ)',
        'Дальние ракеты на подлёте + 25 северных РСЗО (11 пустых фильтруются ЖК) и 4 скрытных БПЛА. Нажми «3» (Север) для крупного плана!',
        '#f59e0b'
      );
    }

    // Сценарий: Атака Хезболлы (РСЗО + БПЛА из случайных точек Южного Ливана по городам севера Израиля)
    launchHezbollahNorthScenario() {
      this.clearSimulation();
      // Без «Купола» на севере по РСЗО над Хайфой стреляла «Праща» из Тель-Авива. Батареи пользователя не трогаем:
      // добавляем две, только если рядом нет ни одной включённой
      const front = window.latLonToXZ(32.95, 35.2);
      const covered = this.systems.some((s) => (s.typeId || s.id) === 'iron-dome' && this.visibleLayers[s.id] && s.centerXZ &&
        Math.hypot(s.centerXZ.x - front.x, s.centerXZ.z - front.z) < 45 * window.KM_TO_UNITS);
      if (!covered) {
        this.addDefenseSystem('iron-dome', 32.794, 35.02);
        this.addDefenseSystem('iron-dome', 32.93, 35.29);
      }
      this._initScenarioRuntime('northern-barrage', 'Атака Хезболлы · Север', 14, false);

      const northCities = [
        { name: 'Хайфа', lat: 32.794, lon: 34.989 },
        { name: 'Нагария', lat: 33.008, lon: 35.098 },
        { name: 'Акко', lat: 32.928, lon: 35.082 },
        { name: 'Кармиэль', lat: 32.919, lon: 35.296 },
        { name: 'Цфат', lat: 32.965, lon: 35.496 },
        { name: 'Кирьят-Шмона', lat: 33.207, lon: 35.571 },
        { name: 'Крайот', lat: 32.835, lon: 35.075 },
        { name: 'Тверия', lat: 32.792, lon: 35.531 }
      ];

      // Переводим камеру на север Израиля и Южный Ливан, чтобы сразу видеть весь фронт
      const northFocus = window.latLonToXZ(32.96, 35.25);
      this.unfollowThreat();
      this.targetCam = {
        targetX: northFocus.x,
        targetY: 0,
        targetZ: northFocus.z,
        distance: 46,
        pitch: 0.56,
        yaw: 0.12
      };

      // Случайная точка в Южном Ливане (севернее Синей линии: Накура, Бинт-Джбейль, Марджаюн, Тир, Хиам)
      const pickSouthLebanon = () => {
        const lon = 35.14 + Math.random() * 0.44;
        const minLat = lon <= 35.46 ? 33.12 : 33.30;
        const lat = minLat + Math.random() * 0.22;
        return [lat, lon];
      };

      const waves = [
        { key: 'rocket', delay: 0 },
        { key: 'rocket', delay: 220 },
        { key: 'drone', delay: 420 },
        { key: 'rocket', delay: 650 },
        { key: 'rocket', delay: 880 },
        { key: 'drone', delay: 1120 },
        { key: 'rocket', delay: 1380 },
        { key: 'rocket', delay: 1620 },
        { key: 'drone', delay: 1900 },
        { key: 'rocket', delay: 2150 },
        { key: 'rocket', delay: 2420 },
        { key: 'drone', delay: 2700 },
        { key: 'rocket', delay: 2980 },
        { key: 'drone', delay: 3280 }
      ];

      waves.forEach((w) => {
        // по времени симуляции: на паузе и в замедлении залп ждёт вместе со всем остальным
        this._scheduleSimEvent(w.delay / 1000, () => {
          const originLL = pickSouthLebanon();
          // Подбираем город севера строго в пределах реальной дальности (<= 70 км для РСЗО)
          const validCities = northCities.filter((c) => {
            const dKm = Math.hypot((c.lat - originLL[0]) * 111, (c.lon - originLL[1]) * 93);
            return w.key === 'rocket' ? dKm >= 6 && dKm <= 68 : dKm >= 15;
          });
          const city = validCities.length
            ? validCities[Math.floor(Math.random() * validCities.length)]
            : northCities[Math.floor(Math.random() * northCities.length)];
          this.launchThreat(w.key, 0, false, {
            originLatLon: originLL,
            targetLatLon: [city.lat, city.lon],
            targetName: city.name
          });
        });
      });
      this._log('СЦЕНАРИЙ: АТАКА ХЕЗБОЛЛЫ', '9× РСЗО и 5× БПЛА из случайных точек Южного Ливана по городам севера Израиля', '#38bdf8');
    }

    launchSalvo(multiplier = 1) {
      const waves = Math.max(1, Math.min(10, Math.round(Number(multiplier) || 1)));
      const seq = [
        { key: 'ballisticSpace', delay: 0 },
        { key: 'ballisticMid', delay: 320 },
        { key: 'cruise', delay: 640 },
        { key: 'rocket', delay: 950 },
        { key: 'drone', delay: 1250 }
      ];
      for (let w = 0; w < waves; w++) {
        const waveOffset = w * 180;
        seq.forEach((item) => {
          const totalDelay = item.delay + waveOffset;
          if (totalDelay === 0) {
            this.launchThreat(item.key, 0.15);
          } else {
            const timerId = setTimeout(() => {
              this._pendingLaunchTimers = this._pendingLaunchTimers.filter((id) => id !== timerId);
              this.launchThreat(item.key, 0.15);
            }, totalDelay);
            this._pendingLaunchTimers.push(timerId);
          }
        });
      }
    }

    // ── Видимая дуга «Тамира» ──
    // ic.pos / ic.velDir во время расчёта хранят физику, а на кадре рисования — точку на кривой
    _createTamirArc(origin, dir, goal, duration, low) {
      const n = (this._tamirShot = (this._tamirShot || 0) + 1);
      const h = Math.sin(n * 12.9898) * 43758.5453;
      return {
        p0: origin.clone(), n0: dir.clone().normalize(), low, tEnd: duration, T: duration, s: 0, shown: false, straight: 0,
        sign: n % 2 ? 1 : -1, mag: 0.6 + 0.4 * (h - Math.floor(h)),
        sx: 0, sz: 0, // горизонтальный «бок», фиксируется при пуске: базис не переворачивается при крутом старте
        pts: new Float64Array(129 * 3), len: new Float64Array(129),
        simPos: new THREE.Vector3(), simDir: new THREE.Vector3(), nose: new THREE.Vector3(),
        goal: goal.clone(), mid: goal.clone(), end: goal.clone(), lastT: 0 // надёжная точка встречи и плавно идущий за ней конец кривой
      };
    }

    // Траектория «Тамира» задаётся целиком при пуске: плавная кривая Безье от ствола до точки встречи,
    // а путь по ней идёт вместе с самой целью. Поэтому нет петель, изломов, «полки» и погони вдоль следа цели:
    // в момент, когда цель доходит до расчётной точки, перехватчик приходит туда же
    _createTamirPlan(origin, dir, threat, hitT, duration) {
      const C = TAMIR_ARC_CONFIG;
      const a = {
        p0: origin.clone(), n0: dir.clone().normalize(), straight: 0, pts: new Float64Array(129 * 3), len: new Float64Array(129),
        end: this._threatPosAt(threat, hitT), t0: threat.t, t1: Math.max(threat.t + 1e-6, hitT), T: Math.max(0.5, duration)
      };
      const E = a.end, n = a.n0;
      const c0 = a.p0.distanceTo(E);
      a.straight = Math.min(0.06 * c0, 0.03);
      const A = a.p0.clone().addScaledVector(n, a.straight);
      const chord = E.clone().sub(A);
      const c = chord.length() || 1e-6;
      chord.divideScalar(c);
      // к точке встречи чуть разворачиваемся навстречу цели, но только если это не петля назад и не заход сверху
      const back = this._threatPosAt(threat, Math.max(0, hitT - 0.004)).sub(this._threatPosAt(threat, Math.min(1, hitT + 0.004))).normalize();
      const d2 = chord.clone();
      if (back.dot(chord) > 0) d2.lerp(back, 0.35);
      if (E.y > A.y) d2.y = Math.max(d2.y, 0.05);
      d2.normalize();
      const rise = E.y - A.y;
      const h1 = Math.min(C.handle * c, 2, Math.max(0.15 * c, (0.8 * rise) / Math.max(0.3, n.y)));
      const x1 = A.x + n.x * h1, y1 = A.y + n.y * h1, z1 = A.z + n.z * h1;
      const x2 = E.x - d2.x * 0.35 * c, y2 = E.y - d2.y * 0.35 * c, z2 = E.z - d2.z * 0.35 * c;
      const P = a.pts;
      for (let i = 0; i <= 128; i++) {
        const u = (i / 128) ** 1.6, v = 1 - u;
        const b0 = v * v * v, b1 = 3 * v * v * u, b2 = 3 * v * u * u, b3 = u * u * u;
        const j = i * 3;
        P[j] = b0 * A.x + b1 * x1 + b2 * x2 + b3 * E.x;
        P[j + 1] = b0 * A.y + b1 * y1 + b2 * y2 + b3 * E.y;
        P[j + 2] = b0 * A.z + b1 * z1 + b2 * z2 + b3 * E.z;
        a.len[i] = i ? a.len[i - 1] + Math.hypot(P[j] - P[j - 3], P[j + 1] - P[j - 2], P[j + 2] - P[j - 1]) : 0;
      }
      return a;
    }

    // Исход пуска решается на подлёте: при промахе перехватчик целится не в цель, а рядом, и пролетает мимо
    // Дальность подрыва БЧ «Хец-2» в единицах сцены; 0 — цель поражается прямым попаданием
    _fuseRange(ic) {
      const m = ic.threat.modelType;
      if ((ic.system.typeId || ic.system.id) !== 'arrow-2' || ic.miss || !this._simFxOn() || (m !== 'ballistic' && m !== 'ghadr')) return 0;
      if (!ic.fuseM) ic.fuseM = ARROW2_FUSE.triggerM[0] + (ARROW2_FUSE.triggerM[1] - ARROW2_FUSE.triggerM[0]) * Math.random();
      return (ic.fuseM / 1000) * window.KM_TO_UNITS;
    }

    _decideOutcome(ic) {
      const STAGE_PK = 99; // %
      ic.decided = true;
      const sysKey = ic.system.typeId || ic.system.id;
      // Падающая ступень медленная и не маневрирует: промах почти исключён, ползунки эффективности на неё не действуют
      const pkPct = ic.threat.isStage ? STAGE_PK : this.systemPk && Number.isFinite(this.systemPk[sysKey]) ? this.systemPk[sysKey] : 95;
      // В Трейлере и «Power» всегда 100% чистое попадание с 1-го раза (никаких двойных перехватов в одном кадре!)
      if (this.trailerRunning || (this.power4 && this.power4.active) || (this.powerRunning && ic.threat === this._power.th) || ic.threat.interceptAltKm || pkPct >= 100 || Math.random() * 100 < pkPct) return;
      ic.miss = true;
      ic.pkPct = pkPct;
      ic.minSep = Infinity;
      if (ic.plan) ic.missFrom = Math.max(0.3, Math.min(0.9, (ic.threat.t - ic.plan.t0) / (ic.plan.t1 - ic.plan.t0)));
      const d = ic.velDir;
      let sx = -d.z, sz = d.x; // вбок от курса
      const sl = Math.hypot(sx, sz);
      if (sl > 1e-6) { sx /= sl; sz /= sl; } else { sx = 1; sz = 0; }
      const mag = ((60 + 90 * Math.random()) / 1000) * window.KM_TO_UNITS; // мимо на 60–150 м
      const side = (Math.random() < 0.5 ? -1 : 1) * 0.8 * mag;
      const up = 0.6 * mag;
      // «вверх» поперёк курса = бок × курс
      ic.missVec.set(sx * side - sz * d.y * up, (sz * d.x - sx * d.z) * up, sz * side + sx * d.y * up);
    }

    _missPassed(ic) {
      this._startCoast(ic, 1 + Math.random());
      ic.threat.interceptorLaunched = false;
      ic.threat.missCount = (ic.threat.missCount || 0) + 1;
      if ((ic.system.typeId || ic.system.id) === 'iron-dome' && this._simFxOn()) ic.threat.ironDomeMissed = true;
      this._log(`ПРОМАХ · ${ic.system.name}`, `КПД ${ic.pkPct}% — цель «${ic.threat.label}» ушла от перехватчика`, '#f59e0b');
      this._emitThreats();
    }

    // Наведение кончилось: перехватчик ещё sec секунд идёт по инерции вверх-в сторону и самоликвидируется
    _startCoast(ic, sec) {
      ic.coast = sec;
      if (ic.pipMarker) { this.simGroup.remove(ic.pipMarker); ic.pipMarker.geometry.dispose(); ic.pipMarker.material.dispose(); ic.pipMarker = null; }
    }

    _coastInterceptor(ic, stepDt, dtStep) {
      ic.elapsed += dtStep;
      ic.elapsedSim += stepDt;
      // у земли круче уходит вверх, чтобы подрыв был в небе, а не на грунте
      ic.velDir.y += (ic.pos.y < 2 * window.KM_TO_UNITS ? 4 : 0.22) * stepDt;
      ic.velDir.normalize();
      ic.pos.addScaledVector(ic.velDir, Math.max(0.1, ic.currentSpeedKmS) * window.KM_TO_UNITS * stepDt);
      ic.coast -= stepDt;
      if (ic.coast > 0 && (ic.velDir.y > 0 || ic.pos.y > this.getTerrainY(ic.pos.x, ic.pos.z) + 0.005)) return;
      ic.alive = false;
      const at = ic.pos.clone();
      this._closeTrail(ic, at);
      this.simGroup.remove(ic.mesh, ic.dot);
      if (ic.flare) this.simGroup.remove(ic.flare);
      if (this.focusedThreatId === ic.id) this.focusedThreatId = null;
      this._spawnMissBurst(at, ic);
      this._emitThreats();
    }

    _flyTamirPlan(ic, liveTarget) {
      const a = ic.plan;
      const u = Math.max(0, Math.min(1, (ic.threat.t - a.t0) / (a.t1 - a.t0)));
      if (u >= 1) {
        ic.pos.copy(liveTarget); // расчётный момент встречи: перехватчик и цель в одной точке
      } else {
        const s = tamirTravel(u * a.T, a.T) / tamirTravel(a.T, a.T);
        this._sampleTamirArc(a, s * (a.straight + a.len[128]), ic.pos, ic.velDir);
      }
      if (ic.miss) {
        const w = Math.max(0, Math.min(1, (u - ic.missFrom) / (1 - ic.missFrom)));
        ic.pos.addScaledVector(ic.missVec, w * w * (3 - 2 * w)); // дуга уводится мимо цели плавно
      }
      const y = Math.max(0, Math.min(1, (u - 0.5) * 2));
      ic.flameMul = 1 - TAMIR_ARC_CONFIG.flameDim * y * y * (3 - 2 * y);
    }

    _restoreTamirArcs() {
      for (const ic of this.interceptors) {
        const a = ic.arc;
        if (!a || !a.shown) continue;
        ic.pos.copy(a.simPos);
        ic.velDir.copy(a.simDir);
        a.shown = false;
      }
    }

    // Таблица из 128 отрезков: кубическая Безье от конца прямого участка до расчётной точки встречи
    // плюс подъём и S-изгиб, у которых на обоих концах нулевые смещение и наклон
    _buildTamirArc(a, end) {
      const C = TAMIR_ARC_CONFIG;
      const n = a.n0;
      const ax = a.p0.x + n.x * a.straight, ay = a.p0.y + n.y * a.straight, az = a.p0.z + n.z * a.straight;
      let dx = end.x - ax, dy = end.y - ay, dz = end.z - az;
      const c = Math.hypot(dx, dy, dz) || 1e-6;
      dx /= c; dy /= c; dz /= c;
      // «вверх» поперёк хорды = бок × хорда
      let ux = -a.sz * dy, uy = a.sz * dx - a.sx * dz, uz = a.sx * dy;
      const ul = Math.hypot(ux, uy, uz) || 1;
      ux /= ul; uy /= ul; uz /= ul;
      const rx = dy * uz - dz * uy, ry = dz * ux - dx * uz, rz = dx * uy - dy * ux;
      let h1 = C.handle * c;
      h1 = Math.min(h1, 2); // на дальних пусках «горка» не выше потолка «Тамира» (2 ед. = 8 км)
      // близкая низкая цель: не задирать кривую заметно выше неё
      if (a.low) h1 = Math.min(h1, Math.max(0.12 * c, Math.max(end.y - a.p0.y, 0.25 * window.KM_TO_UNITS) / (0.45 * Math.max(0.2, n.y))));
      const x1 = ax + n.x * h1, y1 = ay + n.y * h1, z1 = az + n.z * h1;
      const x2 = end.x - dx * 0.33 * c, y2 = end.y - dy * 0.33 * c, z2 = end.z - dz * 0.33 * c;
      const lift = C.arc * c * (a.low ? C.lowArcMul : 1);
      const bend = C.sBend * c * a.sign * a.mag * (a.low ? C.lowSMul : 1);
      const wave = C.wave * c * a.mag * (a.low ? C.lowSMul : 1);
      const P = a.pts;
      for (let i = 0; i <= 128; i++) {
        const u = (i / 128) ** 1.6, v = 1 - u; // у старта точки чаще: там главный разворот
        const b0 = v * v * v, b1 = 3 * v * v * u, b2 = 3 * v * u * u, b3 = u * u * u;
        const w = Math.sin(Math.PI * u) ** 2;
        const q = Math.max(0, Math.min(1, (u - C.waveFrom) / (C.waveTo - C.waveFrom)));
        const wv = wave * Math.sin(Math.PI * q) ** 2 * Math.sin(2 * Math.PI * q);
        const up = lift * w, sd = bend * w * Math.sin(2 * Math.PI * u) + a.sign * wv; // наискось: изгиб виден с любой стороны
        const j = i * 3;
        P[j] = b0 * ax + b1 * x1 + b2 * x2 + b3 * end.x + ux * up + rx * sd;
        P[j + 1] = b0 * ay + b1 * y1 + b2 * y2 + b3 * end.y + uy * up + ry * sd;
        P[j + 2] = b0 * az + b1 * z1 + b2 * z2 + b3 * end.z + uz * up + rz * sd;
        a.len[i] = i ? a.len[i - 1] + Math.hypot(P[j] - P[j - 3], P[j + 1] - P[j - 2], P[j + 2] - P[j - 1]) : 0;
      }
    }

    // Точка и касательная на расстоянии dist от пусковой
    _sampleTamirArc(a, dist, pos, dir) {
      const d = dist - a.straight;
      if (d <= 0) {
        if (pos) pos.copy(a.p0).addScaledVector(a.n0, Math.max(0, dist));
        dir.copy(a.n0);
        return;
      }
      let lo = 0, hi = 128;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (a.len[mid] < d) lo = mid; else hi = mid;
      }
      const P = a.pts, j = lo * 3, k = hi * 3;
      const f = Math.max(0, Math.min(1, (d - a.len[lo]) / (a.len[hi] - a.len[lo] || 1)));
      if (pos) pos.set(P[j] + (P[k] - P[j]) * f, P[j + 1] + (P[k + 1] - P[j + 1]) * f, P[j + 2] + (P[k + 2] - P[j + 2]) * f);
      // Касательная плавно переходит от узла к узлу: без ступенек направления, заметных при слежении
      this._tamirTangent(a, lo, dir);
      const nx = dir.x, ny = dir.y, nz = dir.z;
      this._tamirTangent(a, hi, dir);
      dir.set(nx + (dir.x - nx) * f, ny + (dir.y - ny) * f, nz + (dir.z - nz) * f).normalize();
    }

    _tamirTangent(a, i, dir) {
      if (i === 0) return dir.copy(a.n0);
      const P = a.pts, j = (i - 1) * 3, k = Math.min(128, i + 1) * 3;
      return dir.set(P[k] - P[j], P[k + 1] - P[j + 1], P[k + 2] - P[j + 2]).normalize();
    }

    _applyTamirArcs() {
      const C = TAMIR_ARC_CONFIG;
      for (const ic of this.interceptors) {
        const a = ic.arc;
        if (!a || !ic.alive || a.shown) continue;
        const t = ic.elapsedSim;
        // чем ближе касание, тем плотнее конец кривой держится за точку встречи: в конце без рывка
        const prevT = a.lastT;
        const k = 1 - Math.exp(-(C.follow + 1 / Math.max(0.1, a.tEnd - t)) * Math.max(0, t - prevT)); // follow меньше — поправка точки встречи растянута на весь остаток пути, без изломов
        a.mid.lerp(a.goal, k);
        a.end.lerp(a.mid, k); // два сглаживания подряд: скачок точки не даёт скачка скорости
        a.T += (a.tEnd - a.T) * k; // оценка времени встречи меняется скачками — идём за ней плавно
        const T = Math.max(a.T, t + 0.001);
        a.lastT = t;
        const end = a.end;
        const total = tamirTravel(T, T);
        if (!a.sx && !a.sz) {
          let hx = end.x - a.p0.x, hz = end.z - a.p0.z;
          const hl = Math.hypot(hx, hz);
          if (hl > 1e-6) { hx /= hl; hz /= hl; } else { hx = 1; hz = 0; }
          a.sx = -hz; a.sz = hx;
          const c = a.p0.distanceTo(end);
          a.straight = Math.min(0.1 * c, Math.max(0.01, (1.3 * c * tamirTravel(0.45, T)) / total));
        }
        this._buildTamirArc(a, end);
        a.simPos.copy(ic.pos);
        a.simDir.copy(ic.velDir);
        a.shown = true;
        // Путь наращивается долями остатка: новая оценка T меняет темп, но не перебрасывает ракету вперёд
        const done = tamirTravel(prevT, T);
        if (t > prevT) a.s += (1 - a.s) * Math.min(1, (tamirTravel(t, T) - done) / Math.max(1e-6, total - done));
        const L = a.straight + a.len[128];
        this._sampleTamirArc(a, a.s * L, ic.pos, ic.velDir);
        this._sampleTamirArc(a, Math.min(L, a.s * L + 0.04 * L), null, a.nose);
        // Нос чуть заглядывает внутрь поворота (на прямом участке — строго по пусковой)
        const inTurn = Math.max(0, Math.min(1, (a.s * L - a.straight) / (0.03 * L)));
        a.nose.sub(ic.velDir).multiplyScalar(C.noseLead * inTurn).add(ic.velDir).normalize();
        // Факел слабеет на инерции (дым и физика без изменений)
        const y = Math.max(0, Math.min(1, (t / T - 0.5) * 2));
        ic.flameMul = 1 - C.flameDim * y * y * (3 - 2 * y);
      }
    }

    // Геометрия модели и точки ракеты, которой больше нет в сцене. Материалы не трогаем: вместе с последним
    // материалом пропала бы и собранная программа шейдера, и следующий пуск дал бы рывок
    _freeVehicle(o) {
      if (o.mesh) o.mesh.traverse((n) => { if (n.geometry && !n.isSprite) n.geometry.dispose(); });
      if (o.dot) o.dot.geometry.dispose();
    }

    clearSimulation() {
      for (const s of this.systems) if (s.tubeLids) { s.tubeLids.forEach((l) => (l.visible = true)); s.nextCanisterIdx = 0; }
      if (this.ambient) this.ambient.reset();
      if (this.clouds2) this.clouds2.reset();
      this._camBlendT = this._camBlendDur; // перелёт камеры не переживает сброс
      this._cinExo = this._camBlendSteady = false;
      if (this.plumeAudio) this.plumeAudio.clear();
      if (this.interceptAudio) this.interceptAudio.clear();
      if (this.uavImpactAudio) this.uavImpactAudio.clear();
      if (this.cruiseImpactAudio) this.cruiseImpactAudio.clear();
      if (this.ballisticImpactAudio) this.ballisticImpactAudio.clear();
      if (this.stageImpactAudio) this.stageImpactAudio.clear();
      this._uavEngineCut = 0;
      if (this.powerRunning && !this._powerInternal) this.stopPower('clear');
      if (this._dolly) {
        this._dolly.on = false;
        this._dolly.h = null;
      }
      this._pendingLaunchTimers.forEach((id) => clearTimeout(id));
      this._pendingLaunchTimers = [];
      this._simSchedule = [];
      this.scenarioConfig = null;
      if (this.scenarioRuntime) {
        this.scenarioRuntime = null;
        if (this.callbacks.onScenarioState) this.callbacks.onScenarioState({ active: false });
      }
      this.systems.forEach((s) => {
        s.ammoRemaining = Infinity;
      });
      this.fadingTrails = [];
      this.threats.forEach((t) => {
        this.simGroup.remove(t.mesh, t.dot, t.tag);
        if (t.flare) this.simGroup.remove(t.flare);
        if (t.dropLine) { this.simGroup.remove(t.dropLine); t.dropLine.geometry.dispose(); t.dropLine.material.dispose(); }
        if (t.impactMarker) { this.simGroup.remove(t.impactMarker); t.impactMarker.geometry.dispose(); t.impactMarker.material.dispose(); }
        if (t.reentryWake) this._disposeReentryWake(t.reentryWake, false);
      });
      this.fadingWakes.forEach((w) => {
        this.simGroup.remove(w.ribbonMesh, w.coreLine);
        if (w.smokeMesh) {
          this.simGroup.remove(w.smokeMesh);
          w.smokeGeo.dispose();
          w.smokeMat.dispose();
        }
        w.ribbonGeo.dispose();
        w.ribbonMat.dispose();
        w.lineGeo.dispose();
        w.lineMat.dispose();
      });
      this.fadingWakes = [];
      this.interceptors.forEach((i) => {
        this.simGroup.remove(i.mesh, i.dot);
        if (i.flare) this.simGroup.remove(i.flare);
        if (i.pipMarker) { this.simGroup.remove(i.pipMarker); i.pipMarker.geometry.dispose(); i.pipMarker.material.dispose(); }
      });
      this.lasers.forEach((l) => this.simGroup.remove(l.line));
      this.explosions.forEach((e) => this.simGroup.remove(e.ring));
      this.particles.forEach((p) => {
        this.simGroup.remove(p.sprite);
        p.sprite.material.dispose();
      });
      this.stopPower4();
      if (this.groundImpact) this.groundImpact.reset();
      if (this.uavExplosion) this.uavExplosion.reset();
      if (this.cruiseExplosion) this.cruiseExplosion.reset();
      if (this.ghadrExplosion) this.ghadrExplosion.reset();
      if (this.ballisticExplosion) this.ballisticExplosion.reset();
      if (this.gradExplosion) this.gradExplosion.reset();
      if (this.stageImpact) this.stageImpact.reset();
      this.pendingBooms = null; // после сброса старые удары не догоняют
      this.spentStages.clear();
      window.FlyerModels.clear(this);
      this._sndTrails = [];
      this._stageTrails = [];
      this.solidPlume.clear();
      this._tamirShot = 0;
      this._resetVacuumHalos();
      this._resetExoHalos();
      this._resetAtmoIntercepts();
      this._resetLiquidPlumes();
      this._clearGroup(this.trailsGroup);
      this.threats.forEach((t) => this._freeVehicle(t));
      this.interceptors.forEach((i) => this._freeVehicle(i));
      this.threats = [];
      this.interceptors = [];
      this.lasers = [];
      this.explosions = [];
      this.particles = [];
      this.fadingWakes = [];
      this._pendingLaunchTimers = [];
      this.focusedThreatId = null;
      this._stageCam = null;
      this._followGlide = null;
      this.stageSlowMoTimer = 0;
      this._emitThreats();
    }

    // Высота полёта БПЛА и крылатой по маршруту: заданная маршевая, а над хребтом — рельеф плюс запас.
    // Без этого на высоте 0,5–1 км цели врезались в холмы Иудеи и Иордании и засчитывались как прорыв.
    // Считается один раз на цель; рельеф расширен и сглажен, поэтому подъём начинается заранее и без изломов
    _flyerProfile(threat, cruiseY) {
      const on = !!this.showTerrain3D;
      const old = threat.flyProfile;
      if (old && old.on === on && old.cruiseY === cruiseY) return old;
      const U = window.KM_TO_UNITS;
      const dx = threat.target.x - threat.origin.x;
      const dz = threat.target.z - threat.origin.z;
      const len = Math.hypot(dx, dz) || 1;
      const n = Math.max(24, Math.min(400, Math.ceil(len / U / 1.2)));
      const arc = threat.lateralArc || 0;
      const freq = threat.doglegFreq || 1;
      const g = new Float32Array(n + 1);
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const lat = arc * Math.sin(Math.PI * t * freq) * Math.sin(Math.PI * t);
        g[i] = this.getTerrainY(threat.origin.x + dx * t - (dz / len) * lat, threat.origin.z + dz * t + (dx / len) * lat);
      }
      // На дальних трассах точки стоят реже 1,2 км: гребни между ними тоже учитываются, иначе цель врезалась бы в них
      const sub = Math.min(6, Math.ceil(len / U / n / 1.2 - 0.01));
      for (let i = 0; i < n && sub > 1; i++) {
        for (let j = 1; j < sub; j++) {
          const t = (i + j / sub) / n;
          const lat = arc * Math.sin(Math.PI * t * freq) * Math.sin(Math.PI * t);
          const h = this.getTerrainY(threat.origin.x + dx * t - (dz / len) * lat, threat.origin.z + dz * t + (dx / len) * lat);
          if (h > g[i]) g[i] = h;
          if (h > g[i + 1]) g[i + 1] = h;
        }
      }
      const smoothMax = (src, r) => {
        const a = new Float32Array(n + 1);
        const b = new Float32Array(n + 1);
        for (let i = 0; i <= n; i++) {
          let m = 0;
          for (let k = Math.max(0, i - r); k <= Math.min(n, i + r); k++) if (src[k] > m) m = src[k];
          a[i] = m;
        }
        for (let i = 0; i <= n; i++) {
          let sum = 0;
          let c = 0;
          for (let k = Math.max(0, i - r); k <= Math.min(n, i + r); k++) { sum += a[k]; c++; }
          b[i] = sum / c;
        }
        return b;
      };
      const wide = Math.max(1, Math.round((3 * U * n) / len)); // ~3 км в каждую сторону
      const fly = smoothMax(g, wide);
      const floor = smoothMax(g, 1);
      for (let i = 0; i <= n; i++) {
        fly[i] = Math.max(cruiseY, fly[i] + FLYER_CLEARANCE_KM * U);
        floor[i] += 0.03 * U;
      }
      return (threat.flyProfile = { on, cruiseY, n, fly, floor, dive: Math.max(len / U / FLYER_DIVE_KM, 1 / 0.065) });
    }

    _threatPosAt(threat, t) {
      if (threat.isStage) return threat.path.pos(t * threat.durationSec, new THREE.Vector3()); // падающая ступень: путь рассчитан заранее
      let horizT = t;
      let y;

      if (threat.isCruise) {
        // Крылатая ракета и БПЛА: всегда плавный набор высоты ВВЕРХ с направляющих ПУ (никогда не ныряет вниз со склона!)
        const startY = threat.origin.y || 0;
        const endY = threat.target.y !== undefined ? threat.target.y : this.getTerrainY(threat.target.x, threat.target.z);
        const cruiseY = Math.max(threat.peakY, Math.max(startY, endY) + 0.08);
        const uClimb = Math.min(1, t / 0.065);
        const uDesc = Math.min(1, (1 - t) / 0.065);
        const climbCurve = uClimb * uClimb * (3 - 2 * uClimb);
        const descCurve = uDesc * uDesc * (3 - 2 * uDesc);
        // При t -> 0: от startY вверх к cruiseY; при t -> 1: от cruiseY к endY
        const P = this._flyerProfile(threat, cruiseY);
        const f = Math.max(0, Math.min(1, t)) * P.n;
        const i = Math.min(P.n - 1, Math.floor(f));
        const q = f - i;
        const w = q * q * (3 - 2 * q);
        const flyY = P.fly[i] + (P.fly[i + 1] - P.fly[i]) * w;
        const midY = startY + (flyY - startY) * climbCurve;
        y = endY + (midY - endY) * descCurve;
        // На наборе и снижении холм на пути обходится сверху; пол опускается до земли только у самой цели (FLYER_DIVE_KM),
        // иначе на длинном снижении БПЛА и крылатая ракета врезались бы в холмы за десятки километров до неё
        const near = Math.min(1, (1 - t) * P.dive);
        const floorY = (P.floor[i] + (P.floor[i + 1] - P.floor[i]) * w - endY) * near * near * (3 - 2 * near) + endY;
        y = Math.max(y, startY + (floorY - startY) * climbCurve);
      } else if (threat.modelType === 'ballistic' || threat.modelType === 'ghadr') {
        // Реальная баллистика («Шахаб-3» и «Гадр»):
        // плавный C1-непрерывный гравитационный разворот строго вверх без резких боковых скачков!
        const climbFrac = 0.065;
        if (t < climbFrac) {
          const u = t / climbFrac;
          horizT = 0.5 * climbFrac * u * u; // Производная плавно растёт 0 → 1 (никакого рывка влево!)
        } else {
          horizT = 0.5 * climbFrac + ((t - climbFrac) * (1 - 0.5 * climbFrac)) / (1 - climbFrac);
        }
        const startY = threat.origin.y || 0;
        const endY = threat.target.y !== undefined ? threat.target.y : 0;
        y = startY * (1 - t) + endY * t + 4 * threat.peakY * t * (1 - t);
      } else {
        // Неуправляемые ракеты РСЗО — вылетают из ствола БМ-21 строго ВВЕРХ по параболе (учёт высоты горы старта и высоты цели!)
        const startY = threat.origin.y || 0;
        const endY = threat.target.y !== undefined ? threat.target.y : 0;
        y = startY * (1 - t) + endY * t + 4 * threat.peakY * t * (1 - t);
      }

      const dx = threat.target.x - threat.origin.x;
      const dz = threat.target.z - threat.origin.z;
      const len = Math.hypot(dx, dz) || 1;
      const freq = threat.doglegFreq || 1;
      let latShift = (threat.lateralArc || 0) * Math.sin(Math.PI * horizT * freq) * Math.sin(Math.PI * horizT);
      if (threat.rail) { // первые километры: путь начинается вдоль направляющих пусковой и плавно ложится на расчётный
        const k = window.FlyerModels.lift(threat.rail, (len * horizT) / window.KM_TO_UNITS) * window.KM_TO_UNITS;
        y += k * threat.rail.tan;
        latShift += k * threat.rail.side;
      }
      const x = threat.origin.x + dx * horizT - (dz / len) * latShift;
      const z = threat.origin.z + dz * horizT + (dx / len) * latShift;
      return new THREE.Vector3(x, Math.max(0, y), z);
    }

    _threatTimeToImpact(threat) {
      let t = threat.t, el = threat.elapsedSim, sec = 0;
      const step = 0.25;
      while (t < 1 && sec < 60) {
        const p = this._threatPosAt(threat, t);
        t += (step / threat.durationSec) * this._accelFactor(el, threat.boostSec) * this._ballisticSpeedMod(threat, t, p.y / window.KM_TO_UNITS);
        el += step;
        sec += step;
      }
      return sec;
    }

    _spawnIntercept(threat) {
      const sys = threat.assignedSystem;
      if (!sys || !this.visibleLayers[sys.id]) return;

      this.stats.interceptorsLaunched = (this.stats.interceptorsLaunched || 0) + 1;
      this._emitStats();

      let interceptPos = this._threatPosAt(threat, threat.interceptT);

      const sid = sys.typeId || sys.id;
      if (sid === 'iron-beam') {
        const from = sys.launcherPos
          ? sys.launcherPos.clone()
          : new THREE.Vector3(sys.centerXZ.x, 0.01, sys.centerXZ.z);
        const geo = new THREE.BufferGeometry().setFromPoints([from, interceptPos]);
        const mat = new THREE.LineBasicMaterial({ color: 0x00f5d4, transparent: true, opacity: 1 });
        const line = new THREE.Line(geo, mat);
        line.frustumCulled = false;
        this.simGroup.add(line);
        this.lasers.push({ line, life: 0.65, maxLife: 0.65 });

        this._killThreat(threat, interceptPos, sys.color, sys.colorHex, sys.name, false);
        return;
      }

      const lineGeo = new THREE.BufferGeometry();
      const lineMat = new THREE.LineBasicMaterial({
        color: sys.colorHex,
        transparent: true,
        opacity: 0.95,
        depthWrite: false
      });
      const line = new THREE.Line(lineGeo, lineMat);
      line.frustumCulled = false; // Фикс: шлейф перехватчика ВСЕГДА виден при включении!
      line.renderOrder = 19;
      this.trailsGroup.add(line);

      const icModelMap = {
        'iron-dome': 'tamir',
        'davids-sling': 'stunner',
        'arrow-2': 'arrow2',
        'arrow-3': 'arrow3'
      };
      const mesh = this._createVehicleMesh(icModelMap[sid] || 'rocket', sys.colorHex);
      mesh.visible = false;
      this.simGroup.add(mesh);

      const dotGeo = new THREE.BufferGeometry();
      dotGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
      const dotMat = new THREE.PointsMaterial({ map: dotMap(), alphaTest: 0.35, transparent: true,
        color: sys.colorHex,
        size: 4.5,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0.9,
        depthWrite: false
      });
      const dot = new THREE.Points(dotGeo, dotMat);
      dot.renderOrder = 22;
      this.simGroup.add(dot);

      // Огонёк двигателя перехватчика (у «Тамир» и «Пращи Давида» — реалистичная точечная звёздочка-искра без раздутого ореола)
      const usePinpointSpark = sid === 'iron-dome' || sid === 'davids-sling';
      const icFlareMat = new THREE.SpriteMaterial({
        map: usePinpointSpark ? this.tamirSparkTex : this.glowTex,
        color: usePinpointSpark ? 0xffe8b8 : 0xfff0b3,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const icFlare = new THREE.Sprite(icFlareMat);
      icFlare.renderOrder = 21;
      icFlare.frustumCulled = false;
      icFlare.visible = false;
      this.simGroup.add(icFlare);

      let launchOrigin = sys.launcherPos
        ? sys.launcherPos.clone()
        : new THREE.Vector3(sys.centerXZ.x, 0.01, sys.centerXZ.z);

      // Каждый перехватчик («Железный купол» — 20 ячеек, «Праща Давида» — 12, «Хец-2» и «Хец-3» — по 6 труб)
      // выходит по очереди строго из своего отдельного дула на реальной высоте рельефа!
      if (this.batteryGroup) this.batteryGroup.updateMatrixWorld(true);
      if (sys.podGroup && sys.unitGroup && sys.canisterLocalMuzzles && sys.canisterLocalMuzzles.length) {
        sys.unitGroup.updateMatrixWorld(true);
        const tubeIdx = sys.nextCanisterIdx % sys.canisterLocalMuzzles.length;
        const muzzleLocal = sys.canisterLocalMuzzles[tubeIdx];
        if (sys.tubeLids) {
          if (tubeIdx === 0) sys.tubeLids.forEach((l) => (l.visible = true)); // новый боекомплект
          sys.tubeLids[tubeIdx].visible = false;
        }
        sys.nextCanisterIdx += 1;
        launchOrigin = sys.podGroup.localToWorld(muzzleLocal.clone());
      }
      const minLaunchY = this.getTerrainY(launchOrigin.x, launchOrigin.z) + (sys.tubeLids ? 0.0003 : 0.003);
      if (launchOrigin.y < minLaunchY) launchOrigin.y = minLaunchY;

      // Реальные времена выгорания топлива и ситуативная скорость из единого профиля BMC
      const { boostSec, icSpeedKmS } = this._getInterceptorProfile(sys, threat, true);
      const solved = this._solveExactIntercept(launchOrigin, 0, sid === 'davids-sling' ? 'stunner' : boostSec, icSpeedKmS, threat);
      interceptPos = solved.point;
      const hitDistKm = Math.hypot(interceptPos.x - launchOrigin.x, interceptPos.z - launchOrigin.z) / window.KM_TO_UNITS;
      const liveNowPos = threat.currentPos || this._threatPosAt(threat, Math.min(1, threat.t));
      const threatDistKm = Math.hypot(liveNowPos.x - launchOrigin.x, liveNowPos.z - launchOrigin.z) / window.KM_TO_UNITS;
      // Если расстояние от ПВО до цели <= 10 км — низковысотный перехват (не уходит высоко, держит высоту до ~200 м!)
      const lowAltitudeMode = hitDistKm <= 10 || threatDistKm <= 10;
      const verticalSec = lowAltitudeMode ? 0.55 : sid === 'iron-dome' ? 2.6 : sid === 'davids-sling' ? 2.2 : sid === 'arrow-3' ? 3.2 : sid === 'arrow-2' ? 2.8 : 4.5;
      const realIcDuration = Math.max(0.8, solved.dt);
      threat.interceptT = solved.hitT;

      const dir = sys.launchDir ? sys.launchDir.clone() : new THREE.Vector3(0, 1, 0);

      // Объёмная реалистичная вспышка, искры и клубы дыма из конкретного пускового дула
      this._spawnLaunchFX(launchOrigin, dir, { 'iron-dome': 'tamir', 'davids-sling': 'stunner', 'arrow-2': 'arrow2', 'arrow-3': 'arrow3' }[sid], sys.unitGroup || null, sys.podGroup || null);
      if (sid === 'arrow-3' || sid === 'arrow-2') {
        this._playBallisticIgnitionSound(launchOrigin);
      } else if (sid === 'davids-sling') {
        this._playMlrsLaunchSound(launchOrigin);
      } else if (sid === 'iron-dome') {
        this._playTamirLaunchSound(launchOrigin);
      }

      this._log(
        `ПУСК [${sys.name}]`,
        `Перехватчик (${sys.speed}) → встреча через ${Math.round(realIcDuration)} с${Number.isFinite(sys.ammoRemaining) ? ` · ост. БК: ${Math.max(0, sys.ammoRemaining - 1)}` : ''}`,
        sys.color
      );
      if (Number.isFinite(sys.ammoRemaining)) {
        sys.ammoRemaining = Math.max(0, sys.ammoRemaining - 1);
        if (sys.ammoRemaining === 0) {
          this._log(`БОЕКОМПЛЕКТ ИСЧЕРПАН [${sys.name}]`, `Батарея пуста — следующие цели передаются ниже (Handoff)!`, '#f59e0b');
        }
      }

      // Честный масштаб перехватчиков под реальные размеры в метрах (1 ед = 4000 м):
      // Тамир ~3.04 м (0.00018), Станнер ~4.61 м (0.00024), Хец-2 ~7.15 м (0.00030), Хец-3 ~6.50 м (0.00034)
      const fixedScale =
        sid === 'arrow-3' ? 0.00034 : sid === 'arrow-2' ? 0.00030 : sid === 'davids-sling' ? 0.00024 : 0.00018;

      this.interceptors.push({
        id: 'ic_' + Math.random().toString(36).slice(2, 8),
        threat,
        system: sys,
        origin: launchOrigin,
        pos: launchOrigin.clone(),
        velDir: dir.clone(),
        launchDir: dir,
        launchPos: launchOrigin.clone(),
        fixedScale,
        burnPlan: solved.plan, // «Станнер»: расписание импульсов
        targetPos: interceptPos,
        pipMarker: null,
        t: 0,
        elapsed: 0,
        elapsedSim: 0,
        boostSec,
        verticalSec,
        lowAltitudeMode,
        maxSpeedKmS: icSpeedKmS,
        currentSpeedKmS: icSpeedKmS * 0.18,
        displaySpeedKmS: ARROW_SPEED_ANIM_CONFIG[sid] ? Math.min(icSpeedKmS * 0.25, ARROW_SPEED_ANIM_CONFIG[sid].startSpeedKmS) : null,
        _dispStage2T: -1,
        _dispBurnoutT: -1,
        _dispLastAccel: 0,
        duration: realIcDuration,
        arc: null,
        plan: sid === 'iron-dome' ? this._createTamirPlan(launchOrigin, dir, threat, solved.hitT, realIcDuration) : null,
        pts: [new THREE.Vector3(launchOrigin.x, 0, launchOrigin.z), launchOrigin.clone()],
        line,
        mesh,
        dot,
        flare: icFlare,
        decided: false,
        miss: false,
        missVec: new THREE.Vector3(),
        missFrom: 0.55,
        aimAt: new THREE.Vector3(),
        minSep: Infinity,
        coast: 0,
        alive: true
      });
      this._emitThreats();
    }

    // Живое обновление шлейфа без разрыва (0 м от сопла ракеты) вблизи и на дальней дистанции
    _updateTrailLine(obj, pos, camDist, baseStep = 0.05) {
      if (!obj || !obj.line) return;
      // Вблизи площадки в первые секунды тонкая линия почти прозрачна: из стартового облака выходит дымный след
      // (solid-plume.js), без жёсткой полосы. У «Шахаба» и «Гадра» прозрачность линии ведёт свой код
      if (obj._solid && obj.modelType !== 'ballistic' && obj.modelType !== 'ghadr') {
        const L = LAUNCH_PLUME_VFX_CONFIG.trailLine;
        const m = obj.line.material;
        if (obj._lineOp0 === undefined) obj._lineOp0 = m.opacity;
        const ss = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
        const near = 1 - ss(L.nearCamUnits[0], L.nearCamUnits[1], camDist);
        const young = 1 - ss(L.fadeInSec[0], L.fadeInSec[1], obj.elapsedSim || 0);
        m.opacity = obj._lineOp0 * (1 - (1 - L.minMul) * near * young);
      }
      const minStep = camDist < 1.5 ? 0.004 : baseStep;
      this._hideTrailInPlume(obj);
      if (obj.pts.length === 0) {
        obj.pts.push(pos.clone(), pos.clone());
        obj.line.geometry.setFromPoints(obj.pts);
        return;
      }
      if (obj.pts.length === 1) {
        obj.pts.push(pos.clone());
        obj.line.geometry.setFromPoints(obj.pts);
        return;
      }
      const prevCommitted = obj.pts[obj.pts.length - 2];
      const step = prevCommitted.distanceTo(pos);
      // На изгибе точки ставятся вчетверо плотнее: дуга не распадается на прямые отрезки
      let bend = false;
      if (step >= minStep * 0.25 && step < minStep && obj.pts.length > 2) {
        const u = this._trA || (this._trA = new THREE.Vector3());
        const v = this._trB || (this._trB = new THREE.Vector3());
        u.subVectors(prevCommitted, obj.pts[obj.pts.length - 3]);
        v.subVectors(pos, prevCommitted);
        bend = u.angleTo(v) > 0.07;
      }
      if (bend || step >= minStep) {
        obj.pts[obj.pts.length - 1].copy(pos);
        obj.pts.push(pos.clone());
        obj.line.geometry.setFromPoints(obj.pts);
      } else {
        obj.pts[obj.pts.length - 1].copy(pos);
        const posAttr = obj.line.geometry.attributes && obj.line.geometry.attributes.position;
        if (posAttr && posAttr.count === obj.pts.length) {
          posAttr.setXYZ(posAttr.count - 1, pos.x, pos.y, pos.z);
          posAttr.needsUpdate = true;
        } else {
          obj.line.geometry.setFromPoints(obj.pts);
        }
      }
    }

    // Конец шлейфа в точке подрыва: подвижный кончик переносится туда (а не добавляется ещё одна точка — от неё
    // оставался крюк назад), и линия показывается целиком, без спрятанного в факеле хвоста
    _closeTrail(obj, end) {
      if (!obj || !obj.line || !obj.pts) return;
      const p = obj.pts;
      if (p.length < 2) p.push(end.clone());
      else {
        p[p.length - 1].copy(end);
        while (p.length > 2) {
          const a = p[p.length - 2], b = p[p.length - 3];
          if ((end.x - a.x) * (a.x - b.x) + (end.y - a.y) * (a.y - b.y) + (end.z - a.z) * (a.z - b.z) < 0) {
            p.splice(p.length - 2, 1);
          } else break;
        }
      }
      if (obj._lineOp0 !== undefined && obj.line.material) obj.line.material.opacity = obj._lineOp0;
      obj.line.geometry.setFromPoints(p);
      obj.line.geometry.setDrawRange(0, p.length);
      obj.line.geometry.computeBoundingSphere();
    }

    // Пока горит ЖРД выше плотных слоёв, конец тонкой линии траектории спрятан внутри веера «медузы»:
    // линия начинается там, где веер уже широкий и мягкий, а не торчит сразу за соплом (без аллокаций)
    _hideTrailInPlume(obj) {
      const g = obj.line.geometry;
      const pl = obj.liquidPlume;
      const hide = pl && obj.alive !== false ? pl.hideLen || 0 : 0;
      const n = obj.pts.length;
      if (hide <= 0 || n < 3) {
        if (g.drawRange.count !== Infinity) g.setDrawRange(0, Infinity);
        return;
      }
      const end = obj.pts[n - 1];
      let k = n - 1;
      while (k > 1 && obj.pts[k - 1].distanceTo(end) < hide) k--;
      g.setDrawRange(0, k);
    }

    // Камера следила за целью, и та ударила в землю или была сбита. Раньше кадр вставал намертво в 27 м от взрыва, внутри огня.
    // Теперь центр кадра коротко тормозит, а камера плавно отъезжает, чтобы взрыв был виден целиком. Любое касание камеры отменяет отъезд.
    _startHitDolly(threat, air = false) {
      if (this.powerRunning || this.trailerRunning || (this.power4 && this.power4.active)) return;
      if (air && (this.cinematicIntercept || threat.isStage || !threat.currentPos || threat.currentPos.y > 65 * window.KM_TO_UNITS)) return; // в замедлении и в космосе камеру ведёт своя съёмка
      const to = air ? 0.045 : { uav: 0.03, rocket: 0.03, cruise: 0.045, ghadr: 0.1, ballistic: 0.11 }[threat.modelType];
      if (!to || this.camState.distance >= to) return;
      const a = this._threatPosAt(threat, Math.max(0, Math.min(1, threat.t) - 1e-5)), b = this._threatPosAt(threat, Math.min(1, threat.t));
      const v = b.sub(a).setY(0), L = v.length();
      const slide = Math.min(0.0028, (threat.currentSpeedKmS || 0) * window.KM_TO_UNITS * Math.max(1, this.timeScale) * 0.16); // не дальше 11 м
      if (L > 1e-12) v.multiplyScalar(slide / L);
      this._hitDolly = { age: 0, from: this.camState.distance, to, last: this.camState.distance, yaw: this.targetCam.yaw, pitch: this.targetCam.pitch, v, done: 0 };
      this.targetCam.distance = this.camState.distance;
    }

    _stepHitDolly(dt) {
      const h = this._hitDolly, c = this.camState, g = this.targetCam;
      if (this.focusedThreatId || this.dragMode || this.savedCamBeforeSlowMo || this.powerRunning || this.trailerRunning ||
        (this._keyDes && this._keyDes.on) || Math.abs(g.distance - h.last) > 1e-7 || Math.abs(g.yaw - h.yaw) > 1e-6 || Math.abs(g.pitch - h.pitch) > 1e-6) { this._hitDolly = null; return; }
      h.age += dt;
      const k = Math.min(1, h.age / 1.5), s = k * k * k * (k * (k * 6 - 15) + 10), slid = 1 - Math.exp(-h.age / 0.16), d = slid - h.done;
      h.done = slid;
      for (const q of [c, g]) { q.targetX += h.v.x * d; q.targetZ += h.v.z * d; }
      h.last = g.distance = c.distance = h.from * Math.pow(h.to / h.from, s); // ровный отъезд по масштабу кадра
      if (k >= 1) this._hitDolly = null;
    }

    _killThreat(threat, pos, colorStr, colorHex, systemName, isMiss, impulse = null, ic = null) {
      if (threat.isStage) { // в счёт перехваченных целей ступени не входят
        this.spentStages.fall.onHit(threat, pos, colorStr, colorHex, systemName, impulse, ic);
        return;
      }
      threat.alive = false;
      if (!isMiss) { threat.burst = pos; if (ic) ic.burst = pos; } // следы кончаются точно в точке подрыва
      // Фиксируем конечную точку шлейфа и оставляем шлейф видимым постоянно (до кнопки «Очистить небо»)!
      this._closeTrail(threat, pos);

      this.simGroup.remove(threat.mesh, threat.dot, threat.tag);
      if (threat.flare) this.simGroup.remove(threat.flare);
      if (threat.dropLine) { this.simGroup.remove(threat.dropLine); threat.dropLine.geometry.dispose(); threat.dropLine.material.dispose(); }
      if (threat.impactMarker) { this.simGroup.remove(threat.impactMarker); threat.impactMarker.geometry.dispose(); threat.impactMarker.material.dispose(); }
      if (threat.reentryWake) {
        this._disposeReentryWake(threat.reentryWake, true);
        threat.reentryWake = null;
      }
      if (this.focusedThreatId === threat.id) {
        this.focusedThreatId = null;
        this._startHitDolly(threat, !isMiss);
      }

      this._spawnExplosionFX(pos, colorHex, isMiss, threat.modelType, impulse, threat, ic);

      if (isMiss) {
        if (!threat.openArea) {
          this.stats.missed += 1;
          if (this.scenarioRuntime) this.scenarioRuntime.cityHits += 1;
          this._log(`ПРОРЫВ: ${threat.label}`, `Попадание: ${threat.impactArea || 'район цели'}`, '#ef4444');
        } else {
          this._log(`ПАДЕНИЕ В ПУСТУЮ ЗОНУ`, `${threat.label} → ${threat.impactArea || 'поле/море'} (безопасно)`, '#64748b');
        }
      } else {
        this.stats.intercepted += 1;
        const altKm = Math.max(0.1, Number((pos.y / window.KM_TO_UNITS).toFixed(1)));
        if (this.scenarioRuntime) {
          this.scenarioRuntime.intercepted += 1;
          if (altKm < this.scenarioRuntime.minInterceptAltKm) {
            this.scenarioRuntime.minInterceptAltKm = altKm;
          }
        }
        this._log(`ПЕРЕХВАТ [${systemName}]`, `${threat.label} (${altKm} км)`, colorStr);
      }
      if (this.scenarioRuntime) {
        this.scenarioRuntime.resolvedThreats += 1;
      }
      this._emitStats();
      this._emitThreats();
    }

    _emitStats() {
      if (this.callbacks.onStatsChange) this.callbacks.onStatsChange({ ...this.stats });
    }

    _log(title, detail, color) {
      if (this.callbacks.onLog) {
        this.callbacks.onLog({
          time: new Date().toLocaleTimeString('ru-RU', { hour12: false }),
          title,
          detail,
          color
        });
      }
    }

    _update(dt) {
      this._restoreTamirArcs(); // физика считается по расчётным позициям, не по видимой дуге
      // Плавное движение камеры с клавиатуры (пропорционально текущему зуму вплоть до уровня земли!)
      // Желаемая скорость камеры от клавиш (ед./с); инерция — в _integrateKeyMove
      const kd = this._keyDes || (this._keyDes = { x: 0, y: 0, z: 0, on: false });
      kd.x = kd.y = kd.z = 0;
      kd.on = false;
      if (this.keys.size > 0 && !this.menuLocked) {
        const K = this.keys;
        const C = this.camCtl;
        const f = (K.has('KeyW') || K.has('ArrowUp') ? 1 : 0) - (K.has('KeyS') || K.has('ArrowDown') ? 1 : 0); // вперёд / назад
        const str = (K.has('KeyD') || K.has('ArrowRight') ? 1 : 0) - (K.has('KeyA') || K.has('ArrowLeft') ? 1 : 0); // вправо / влево
        const vert = (K.has('KeyE') ? 1 : 0) - (K.has('KeyQ') || K.has('KeyC') ? 1 : 0); // E — вверх, Q / C — вниз
        const zoomIn = K.has('Equal') || K.has('NumpadAdd');
        const zoomOut = K.has('Minus') || K.has('NumpadSubtract');
        // Скорость — от высоты камеры над рельефом: у ПУ метры в секунду, с орбиты сотни километров. Пробел — только пауза
        const boost = K.has('ShiftLeft') || K.has('ShiftRight') ? C.shiftMultiplier : K.has('AltLeft') || K.has('AltRight') ? C.slowMultiplier : 1.0;
        const altRef = this._camAltRef();
        const moveSpeed = altRef * C.moveSpeedPerAlt * C.moveSensitivity * boost * dt;
        const vertSpeed = altRef * C.vertSpeedPerAlt * C.moveSensitivity * boost * dt;
        const sinY = Math.sin(this.camState.yaw);
        const cosY = Math.cos(this.camState.yaw);
        // Осмотр ЛКМ / пальцем идёт прямо сейчас — клавиши двигают камеру, не мешая повороту, но медленнее
        const looking = this.dragMode === 'orbit' && this._lookOn;
        if (f || str || vert) this.unfollowThreat();
        if (f || str || vert || zoomIn || zoomOut) this._endExoDolly(true);
        if ((f || str || vert) && !zoomIn && !zoomOut && this._canLookInPlace()) {
          // Свободный полёт: двигается сама позиция камеры, направление взгляда не меняется ни при каком наклоне
          // (раньше двигалась точка взгляда, и у земли при взгляде вверх камеру перекидывало через ограничение по рельефу).
          // По горизонтали — по курсу взгляда, по высоте — строго по Y; точка взгляда пересчитывается из позиции
          if (!this._lookOn) this._startLook();
          const mul = (looking ? C.lookingMoveMultiplier : 1) / Math.max(dt, 1e-4);
          kd.x = (-sinY * f + cosY * str) * moveSpeed * mul;
          kd.z = (-cosY * f - sinY * str) * moveSpeed * mul;
          kd.y = vert * vertSpeed * mul;
          kd.on = true;
        } else if (f || str || vert || zoomIn || zoomOut) {
          this._lookOn = false;
          let moved = false;
          if (f || str) {
            this.targetCam.targetX += (-sinY * f + cosY * str) * moveSpeed;
            this.targetCam.targetZ += (-cosY * f - sinY * str) * moveSpeed;
            moved = true;
          }
          if (vert) {
            // Вместе с WASD: точка взгляда сдвигается по высоте, дистанция и наклон прежние
            const floorY = this.getTerrainY(this.targetCam.targetX, this.targetCam.targetZ);
            // точка взгляда уже на земле — Q продолжает снижать камеру, подъезжая к этой точке (иначе во время кинокадра Q «не работает»)
            if (vert < 0 && this.targetCam.targetY <= floorY + 1e-6) this.targetCam.distance = Math.max(0.0015, this.targetCam.distance * Math.pow(0.45, dt * boost));
            this.targetCam.targetY = Math.max(0, Math.min(C.maxAltKm * window.KM_TO_UNITS, this.targetCam.targetY + vert * vertSpeed));
            moved = true;
          }
          // Зум клавишами + / -
          if (zoomIn) this.targetCam.distance = Math.max(0.0015, this.targetCam.distance * Math.pow(0.45, dt * C.zoomSensitivity * boost));
          if (zoomOut) this.targetCam.distance = Math.min(620, this.targetCam.distance * Math.pow(2.2, dt * C.zoomSensitivity * boost));
          if (moved) {
            this.unfollowThreat();
            this.targetCam.targetX = Math.max(-420, Math.min(480, this.targetCam.targetX));
            this.targetCam.targetZ = Math.max(-360, Math.min(380, this.targetCam.targetZ));
          }
        }
      }

      this._integrateKeyMove(dt);

      if (this._smoothFollowTimer > 0) {
        this._smoothFollowTimer = Math.max(0, this._smoothFollowTimer - dt);
      }
      // Инерция: экспоненциальный фильтр от реального dt кадра (не simDt) — одинаково на 60/144 Гц, на паузе и в слоу-мо
      const damp = 1 - Math.exp(-(this._smoothFollowTimer > 0 ? 4.2 : this._camLambda()) * dt);
      if ((this.autoRotate || this.menuIdleOrbit) && !this.dragMode) {
        this.targetCam.yaw += dt * (this.menuIdleOrbit ? 0.055 : 0.12);
      }

      if (this._lookOn && this.targetCam === this._lookTC && this.targetCam === this._lookSmFor) {
        // Осмотр с места: два фильтра подряд — первый быстрый (убирает ступеньки мыши, старт без рывка), второй задаёт
        // короткий занос. Суммарное отставание меньше, чем у одного фильтра орбиты: камера не «вязнет» за курсором
        const a = 1 - Math.exp(-60 * dt);
        const a2 = 1 - Math.exp(-this._camLambda() * 1.6 * dt);
        this._lookSmYaw += (this.targetCam.yaw - this._lookSmYaw) * a;
        this._lookSmPitch += (this.targetCam.pitch - this._lookSmPitch) * a;
        this.camState.yaw += (this._lookSmYaw - this.camState.yaw) * a2;
        this.camState.pitch += (this._lookSmPitch - this.camState.pitch) * a2;
      } else {
        this.camState.yaw += (this.targetCam.yaw - this.camState.yaw) * damp;
        this.camState.pitch += (this.targetCam.pitch - this.camState.pitch) * damp;
      }
      this.camState.distance += (this.targetCam.distance - this.camState.distance) * damp;
      if (this._hitDolly) this._stepHitDolly(dt);

      this.time += dt;
      // Автоматический перенос на боковую смотровую точку и замедление ТОЛЬКО в момент самого перехвата:
      // до входа в смотровую точку (sepUnits <= 0.24) время идёт на 100% полной выбранной скорости (1×/10×/50×) без торможения!
      let cinematicActive = false;
      let cinematicPair = null;
      let cinematicMid = null;
      let cinematicDist = null;
      let cinematicYaw = null;
      let cinematicPitch = null;
      let cinematicScale = this.timeScale;
      if (this.cinematicIntercept && this.timeScale > 0) {
        let bestIc = null;
        let bestSep = Infinity;
        for (const ic of this.interceptors) {
          if (!ic.alive || ic.miss || ic.coast > 0 || !ic.threat || !ic.threat.alive || this._quietStageHit(ic)) continue;
          const thPos = ic.threat.currentPos || this._threatPosAt(ic.threat, Math.min(1, ic.threat.t));
          const sepUnits = ic.pos.distanceTo(thPos);
          if (sepUnits <= (this.powerRunning ? (this._power && this._power.cfg.cutSepUnits) || POWER_SEQUENCE_CONFIG.cutSepUnits : this.trailerRunning ? 0.036 : SIM_SLOWMO_FX_CONFIG.cutSepUnits) && sepUnits < bestSep) {
            bestSep = sepUnits;
            bestIc = ic;
          }
        }
        if (bestIc) {
          const isNewSlowMo = !this.savedCamBeforeSlowMo;
          if (isNewSlowMo) {
            this.savedCamBeforeSlowMo = { ...this.targetCam };
          }
          const thPos = bestIc.threat.currentPos || this._threatPosAt(bestIc.threat, Math.min(1, bestIc.threat.t));
          const closingKmS = Math.max(0.25, (bestIc.currentSpeedKmS || 0.5) + (bestIc.threat.currentSpeedKmS || 0.5));
          cinematicActive = true;
          cinematicPair = bestIc;
          cinematicMid = bestIc.pos.clone().add(thPos).multiplyScalar(0.5);
          // Центр кадра — неподвижная точка встречи (упреждение перехватчика): ракеты входят с краёв и сходятся в центре
          if (bestIc.targetPos && bestIc.targetPos.distanceTo(cinematicMid) < 0.1) cinematicMid.copy(bestIc.targetPos);
          // Фиксируем угол смотровой точки ОДИН раз при входе (чтобы камера НИКОГДА не прыгала на 180° в момент сближения!)
          if (isNewSlowMo || this.slowMoYaw === undefined || this.slowMoYaw === null) {
            this._enterSlowMoView(cinematicMid, bestIc.pos, thPos);
          }
          cinematicYaw = this.slowMoYaw;
          cinematicPitch = this.slowMoPitch;
          // Смотровая точка приближена в 2× (0.024) — цели входят с краёв кадра и летят до точного физического касания!
          cinematicDist = (this.powerRunning && this._power && this._power.cfg.finaleDistUnits) || this.slowMoDist || 0.024;
          cinematicScale = this._cinEntryScale(closingKmS);
          this.slowMoFocusPos = cinematicMid.clone();
        } else if (this.slowMoHoldTimer <= 0 && this.savedCamBeforeSlowMo && !this.trailerRunning && !this.powerRunning) {
          // кинокадр начался, а пара пропала без попадания: не оставляем режим «замедления» включённым навсегда
          if (!this.slowMoUserAim && !this.slowMoFromFollow) {
            this._startCamBlend(SIM_SLOWMO_FX_CONFIG.camOutSec);
            this.targetCam = { ...this.savedCamBeforeSlowMo };
            this.camState = { ...this.savedCamBeforeSlowMo };
          }
          this.savedCamBeforeSlowMo = null;
          this.slowMoFocusPos = null;
        } else if (this.slowMoHoldTimer > 0) {
          this.slowMoHoldTimer = Math.max(0, this.slowMoHoldTimer - dt);
          if (this.slowMoHoldTimer === 0 && this.savedCamBeforeSlowMo) {
            // Завершаем остатки взрыва в точке перехвата ДО возврата в свободный полёт, чтобы он не «догорал» в обычном режиме!
            if (this.slowMoFocusPos) {
              for (const ex of this.explosions) {
                if (ex.mesh && ex.mesh.position.distanceTo(this.slowMoFocusPos) < 1.5) {
                  ex.life = 0;
                  this.simGroup.remove(ex.mesh);
                }
              }
              this.explosions = this.explosions.filter((ex) => ex.life > 0);
              for (const p of this.particles) {
                if (p.mesh && p.mesh.position.distanceTo(this.slowMoFocusPos) < 2.0) {
                  p.life = 0;
                  this.simGroup.remove(p.mesh);
                }
              }
              this.particles = this.particles.filter((p) => p.life > 0);
            }
            // «Power»: камера остаётся там, где закончилась сцена (без прыжка назад к кадру полёта)
            if (!this.trailerRunning && !this.powerRunning && !this.slowMoUserAim && !this.slowMoFromFollow) {
              this._startCamBlend(SIM_SLOWMO_FX_CONFIG.camOutSec);
              this.targetCam = { ...this.savedCamBeforeSlowMo };
              this.camState = { ...this.savedCamBeforeSlowMo };
            }
            this.savedCamBeforeSlowMo = null;
            this.slowMoFocusPos = null;
          } else {
            cinematicActive = true;
            cinematicMid = this.slowMoFocusPos;
            cinematicDist = (this.powerRunning && this._power && this._power.cfg.finaleDistUnits) || this.slowMoDist || 0.024;
            cinematicYaw = this.slowMoYaw !== undefined ? this.slowMoYaw : null;
            cinematicPitch = this.slowMoPitch !== undefined ? this.slowMoPitch : -0.06;
            cinematicScale = 0.32;
            const dl = this._dolly;
            if (dl && dl.on) {
              // Авто-отъезд: центр и дистанцию ведёт _stepExoDolly, взгляд — кинокадр, пока пользователь не повернул его сам
              if (this.dragMode) dl.userAim = true;
              cinematicMid = dl.center;
              cinematicDist = null;
              if (dl.userAim) cinematicYaw = null;
              cinematicScale = dl.scale;
              this._stepExoDolly(dt);
            } else if (this.powerRunning && this._power && this._power.cfg.afterPullUnits) {
              // «Power», перехват в атмосфере (дым): дистанцией после подрыва ведает сценарий — без рывка
              cinematicDist = null;
            }
          }
        }
      }

      // Заатмосферный перехват: темп заранее плавно (экспоненциально по часам) спадает к темпу кинокадра,
      // чтобы вход в замедление не был скачком 10× → 0,01×. Расчёт только по текущим позициям, без аллокаций
      if (EXO_DOLLY_CONFIG.preBrakeEnabled && this.cinematicIntercept && this.timeScale > 0 && !cinematicActive) {
        const DB = EXO_DOLLY_CONFIG;
        const U = window.KM_TO_UNITS;
        let want = Infinity;
        for (const ic of this.interceptors) {
          const th = ic.threat;
          if (!ic.alive || ic.miss || ic.coast > 0 || !th || !th.alive || !th.currentPos) continue;
          if (th.currentPos.y / U < DB.preBrakeMinAltKm) continue;
          const closing = Math.max(0.25, (ic.currentSpeedKmS || 0.5) + (th.currentSpeedKmS || 0.5));
          const tti = Math.max(0, ic.pos.distanceTo(th.currentPos) / U - 0.144) / closing;
          const s = Math.max(this._cinEntryScale(closing), tti / DB.preBrakeRealSec);
          if (s < want) want = s;
        }
        if (want < cinematicScale) cinematicScale = want;
      }
      // Выход из сцены: темп возвращается к выбранному не скачком, а плавно
      if (cinematicActive) {
        this._cinExitT = -1;
        this._cinExitFrom = cinematicScale;
      } else if (this._cinExitFrom > 0) {
        if (this._cinExitT < 0) this._cinExitT = 0;
        this._cinExitT += dt;
        const q = Math.min(1, this._cinExitT / EXO_DOLLY_CONFIG.exitRampSec);
        if (q >= 1 || this.timeScale === 0) this._cinExitFrom = 0;
        else if (cinematicScale > this._cinExitFrom) {
          const qs = q * q * (3 - 2 * q);
          cinematicScale = Math.min(cinematicScale, this._cinExitFrom * Math.pow(cinematicScale / this._cinExitFrom, qs));
        }
      }

      // Замедление на 1.5 секунды при отделении ступеней и сбросе обтекателя «Хец-3» в режиме «Трейлер»
      if (!cinematicActive && this.stageSlowMoTimer > 0) {
        this.stageSlowMoTimer = Math.max(0, this.stageSlowMoTimer - dt);
        cinematicScale = 0.25;
        if (this.focusedThreatId) {
          this.targetCam.distance = Math.min(this.targetCam.distance, 0.0085);
        }
      } else if (!cinematicActive && this.trailerRunning && this.trailerSpeedMult > 1) {
        cinematicScale = this.timeScale * this.trailerSpeedMult;
      }

      const scene = this.power4;
      if (scene && scene.active && scene.slowScale) cinematicScale *= scene.slowScale(); // замедление внутри сцены (Power 5)
      this.currentEffectiveScale = cinematicScale;
      if (this.powerRunning) this._updatePower(dt, dt * cinematicScale);
      // «Power 4» ждёт, пока загрузится карта и кадры пойдут ровно: сцена стоит, время не идёт
      const simDt = this.power4 && this.power4.waiting ? 0 : dt * cinematicScale;
      const distance = this.camState.distance;

      // Обрабатываем очередь симуляционных волн сценариев (строго по симуляционному времени simDt!)
      if (this._simSchedule && this._simSchedule.length && simDt > 0) {
        const due = [];
        for (let i = this._simSchedule.length - 1; i >= 0; i--) {
          this._simSchedule[i].remainingSim -= simDt;
          if (this._simSchedule[i].remainingSim <= 0) {
            due.push(this._simSchedule[i].fn);
            this._simSchedule.splice(i, 1);
          }
        }
        for (const fn of due) fn();
      }

      // Маленькая аккуратная точка на карте и реалистичный масштаб 3D-модели при приближении/слежении
      const dotRadius = Math.max(0.11, Math.min(1.4, distance * 0.0025));
      const tagH = Math.max(0.45, Math.min(10, distance * 0.0085));

      let focusedPos = null;

      // 1. Пошаговая физика (адаптивный sub-stepping): при сближении ракет (< 6 ед.) шаг <= 0.004 с →
      // 100% исключает проскок Хец-3 сквозь Шахаб-3 и гарантирует точное физическое касание нос-в-нос на любой скорости (до 100×)!
      let minActivePairDist = Infinity;
      for (const ic of this.interceptors) {
        if (!ic.alive || ic.coast > 0 || !ic.threat || !ic.threat.alive) continue;
        const thP = ic.threat.currentPos || this._threatPosAt(ic.threat, Math.min(1, ic.threat.t));
        const d = ic.pos.distanceTo(thP);
        if (d < minActivePairDist) minActivePairDist = d;
      }
      const targetMaxStepDt = cinematicActive
        ? 0.0005
        : minActivePairDist < 6.0
          ? 0.004
          : 0.1;
      // В «Power» последний кадр подлёта идёт на большом темпе: лимит подшагов поднят, чтобы кинокадр начинался
      // ровно на краю смотровой точки (~144 м между ракетами), а не «внутри» — иначе ракеты появляются у центра
      const subStepCap = this.powerRunning && minActivePairDist < 6.0 ? 2000 : 240;
      const subSteps = simDt > 0 ? Math.min(subStepCap, Math.max(1, Math.ceil(simDt / targetMaxStepDt))) : 1;
      const stepDt = simDt / subSteps;

      let stopSubStepsForCinematic = false;
      for (let step = 0; step < subSteps && !stopSubStepsForCinematic; step++) {
        // Обновляем все цели
        for (const threat of this.threats) {
          if (!threat.alive) continue;
          const prevPos = threat.currentPos || this._threatPosAt(threat, Math.min(1, threat.t));
          threat.elapsedSim += stepDt;
          const accel = this._accelFactor(threat.elapsedSim, threat.boostSec);
          const altKmNow = (prevPos.y || 0) / window.KM_TO_UNITS;
          const ballisticSpeedMod = this._ballisticSpeedMod(threat, threat.t, altKmNow);
          threat.t += (stepDt / threat.durationSec) * accel * ballisticSpeedMod;
          const pos = this._threatPosAt(threat, Math.min(1, threat.t));
          if (stepDt > 1e-6) {
            const measuredKmS = Math.min(
              threat.maxSpeedKmS,
              pos.distanceTo(prevPos) / (window.KM_TO_UNITS * stepDt)
            );
            threat.currentSpeedKmS = Math.min(
              threat.maxSpeedKmS,
              threat.currentSpeedKmS * 0.7 + measuredKmS * 0.3
            );
          }
          threat.currentPos = pos;
          threat.currentAltKm = Math.max(0, Math.round((pos.y / window.KM_TO_UNITS) * 10) / 10);

          // Система боевого управления (BMC — Multi-Battery Layered Defense Handoff / Shoot-Look-Shoot):
          // выбирает ближайшую/лучшую батарею без погони вдогон и перенацеливает при отключении верхнего эшелона!
          if (!threat.interceptorLaunched && threat.elapsedSim - (threat.lastBmcCheckSim || -1) >= 0.25) {
            // Цели одного залпа проверяются вразнобой: раньше все попадали в один кадр, и он замирал каждые 0,25 с
            const spread = threat.lastBmcCheckSim === -1 && this._simFxOn() ? (this._bmcPhase = ((this._bmcPhase || 0) + 0.618034) % 1) * 0.25 : 0;
            threat.lastBmcCheckSim = threat.elapsedSim - spread;
            const bmcNow = this._selectBmcAssignment(threat, pos);
            const prevSys = threat.assignedSystem;
            const nextSys = bmcNow ? bmcNow.sys : null;
            const nextRule = bmcNow ? bmcNow.rule : null;

            if ((prevSys && !nextSys) || (nextSys && (!prevSys || prevSys.id !== nextSys.id))) {
              threat.assignedSystem = nextSys;
              threat.assignedRule = nextRule;
              if (prevSys && nextSys && prevSys.id !== nextSys.id) {
                this._log(
                  `🔄 ПЕРЕДАЧА ЦЕЛИ (BMC) [${prevSys.name} → ${nextSys.name}]`,
                  `«${threat.label}» передана батарее ${nextSys.name}`,
                  nextSys.color
                );
              }
            } else {
              threat.assignedRule = nextRule;
            }

            if (bmcNow && bmcNow.readyToFire && threat.assignedSystem && threat.assignedRule) {
              const sys = threat.assignedSystem;
              const rule = threat.assignedRule;
              const sid = sys.typeId || sys.id;
              const batPos = sys.launcherPos || new THREE.Vector3(sys.centerXZ.x, 0, sys.centerXZ.z);
              const distToBatKm = Math.hypot(pos.x - batPos.x, pos.z - batPos.z) / window.KM_TO_UNITS;
              const nearBatteries =
                distance < 0.25 && Math.hypot(this.camState.targetX, this.camState.targetZ) < 0.25;

              // Оптимальный момент пуска уже рассчитан физически в _evaluateBatteryForThreat (после апогея и вблизи цели для ЖК)!
              const minTriggerT = nearBatteries ? 0.002 : 0.04;
              const distOk =
                rule.terminalOnly || sid === 'arrow-3' || sid === 'arrow-2' || threat.modelType === 'rocket'
                  ? true
                  : distToBatKm <= rule.maxRangeKm * 1.12;

              // «Тамир» (первый и любой повторный пуск): цель и точка встречи выше 2 км, до падения больше 10 с
              let tamirOk = true;
              if (sid === 'iron-dome' && this._simFxOn() && !threat.noReengage && threat.t >= minTriggerT && distOk) {
                const U = window.KM_TO_UNITS;
                const pipY = bmcNow.solved ? bmcNow.solved.point.y : pos.y;
                const pip = bmcNow.solved ? bmcNow.solved.point : pos;
                const low = pos.y <= TAMIR_MIN_ALT_KM * U || pipY <= TAMIR_MIN_ALT_KM * U
                  || pipY - this.getTerrainY(pip.x, pip.z) < TAMIR_MIN_PIP_AGL_KM * U;
                const flyer = threat.isCruise || threat.modelType === 'uav' || threat.modelType === 'cruise';
                tamirOk = flyer
                  ? (1 - threat.t) * threat.durationSec > TAMIR_LOW_FLYER_TTI_SEC
                  : !low && this._threatTimeToImpact(threat) > TAMIR_MIN_TTI_SEC;
                // падающая цель (или БПЛА/крылатая у земли) выше уже не поднимется: больше не проверяем
                if (!tamirOk && (threat.t > 0.5 || threat.isCruise)) {
                  threat.noReengage = true;
                  this._log(`ПУСК ЗАПРЕЩЁН · ${sys.name}`, `«${threat.label}»: высота ${(pos.y / U).toFixed(1)} км, встреча ${(pipY / U).toFixed(1)} км`, '#f59e0b');
                }
              }

              // Остальные батареи после промаха не достреливают на последних секундах или у самой земли
              if (sid !== 'iron-dome' && threat.missCount && !threat.noReengage && threat.t >= minTriggerT && distOk) {
                const speedUp = this._accelFactor(threat.elapsedSim, threat.boostSec) * this._ballisticSpeedMod(threat, threat.t, altKmNow);
                const ttiSec = ((1 - threat.t) * threat.durationSec) / Math.max(1, speedUp);
                const pipKm = bmcNow.solved ? bmcNow.solved.point.y / window.KM_TO_UNITS : pos.y / window.KM_TO_UNITS;
                if (ttiSec < REENGAGE_MIN_TTI_SEC || (!threat.isCruise && pipKm < REENGAGE_MIN_PIP_KM)) { // БПЛА и крылатые всегда летят низко: для них только по времени
                  threat.noReengage = true;
                  this._log(`ДОСТРЕЛ ОТМЕНЁН · ${sys.name}`, `«${threat.label}»: до падения ${Math.round(ttiSec)} с, встреча на ${pipKm.toFixed(1)} км`, '#f59e0b');
                }
              }

              if (tamirOk && !threat.noReengage && threat.t >= minTriggerT && distOk) {
                threat.interceptorLaunched = true;
                this._spawnIntercept(threat);
                // В Трейлере немедленно прерываем оставшиеся подшаги ускорения, чтобы камера поймала ПЕРЕХВАТЧИК РОВНО НА 0.00 С ВЫХОДА ИЗ ТРУБЫ!
                if (this.trailerRunning && this._trailerPhase === 'waitIntercept' && threat === this._trailerThreat) {
                  stopSubStepsForCinematic = true;
                  break;
                }
              }
            }
          }

          // БПЛА и крылатая ракета снижаются полого: без поправки они ещё десятки метров шли бы под видимой картой (её плитки
          // лежат на 0.0016 выше рельефа). Подрыв — в миг, когда корпус касается видимой поверхности
          const flyer = threat.modelType === 'uav' || threat.modelType === 'cruise';
          const hitMountain =
            (this.showTerrain3D || flyer) &&
            threat.t > 0.035 &&
            pos.y <= this.getTerrainY(pos.x, pos.z) + (flyer ? 0.0017 : 0.001);
          if (threat.t >= 1 || hitMountain) {
            if (hitMountain) {
              pos.y = this.getTerrainY(pos.x, pos.z) + 0.002;
            }
            this._killThreat(threat, pos, '#ef4444', 0xef4444, '', true);
          }
        }

        this.spentStages.fall.physStep(stepDt); // падающие ступени движутся в том же подшаге

        // Обновляем все перехватчики с честным физическим шагом и гарантированным перехватом
        for (const ic of this.interceptors) {
          if (!ic.alive) continue;
          if (ic.coast > 0) {
            this._coastInterceptor(ic, stepDt, (dt / subSteps) * Math.max(1, Math.min(3, this.timeScale)));
            continue;
          }
          if (!ic.threat || !ic.threat.alive) {
            // Цель уже сбита или упала: лишний перехватчик уходит в небо и самоликвидируется
            if (this._simFxOn()) {
              this._startCoast(ic, 1.5 + Math.random());
              continue;
            }
            ic.alive = false;
            if (ic.line) ic.line.geometry.setDrawRange(0, Infinity);
            this.simGroup.remove(ic.mesh, ic.dot);
            if (ic.flare) this.simGroup.remove(ic.flare);
            if (ic.pipMarker) { this.simGroup.remove(ic.pipMarker); ic.pipMarker.geometry.dispose(); ic.pipMarker.material.dispose(); ic.pipMarker = null; }
            if (this.focusedThreatId === ic.id) this.focusedThreatId = null;
            this._emitThreats();
            continue;
          }

          const prevPos = ic.pos.clone();
          ic.elapsed += (dt / subSteps) * Math.max(1, Math.min(3, this.timeScale));
          ic.elapsedSim += stepDt;

          const icAccel = this._accelFactor(ic.elapsedSim, ic.burnPlan || ic.boostSec);
          const speedKmS = ic.maxSpeedKmS * icAccel;
          const stepUnits = speedKmS * window.KM_TO_UNITS * stepDt;

          const liveTarget = ic.threat.currentPos || this._threatPosAt(ic.threat, Math.min(1, ic.threat.t));
          const distToLive = ic.pos.distanceTo(liveTarget);

          // Гарантированный перехват кадра ровно в момент входа целей в края смотровой точки (<= 0.036, видимая ширина кадра ~0.038!):
          // цели уже в кадре с 1-й миллисекунды, без пустого ожидания в небе!
          // «Power»: склейка в смотровую точку чуть раньше (176 м) — обе ракеты ещё за краями кадра и входят в него сами
          if (this.cinematicIntercept && !cinematicActive && !this._quietStageHit(ic) && distToLive <= (this.powerRunning ? (this._power && this._power.cfg.cutSepUnits) || POWER_SEQUENCE_CONFIG.cutSepUnits : this.trailerRunning ? 0.036 : SIM_SLOWMO_FX_CONFIG.cutSepUnits)) {
            cinematicActive = true;
            cinematicPair = ic;
            cinematicMid = ic.pos.clone().add(liveTarget).multiplyScalar(0.5);
            if (ic.targetPos && ic.targetPos.distanceTo(cinematicMid) < 0.1) cinematicMid.copy(ic.targetPos);
            if (!this.savedCamBeforeSlowMo) {
              this.savedCamBeforeSlowMo = { ...this.targetCam };
              this._enterSlowMoView(cinematicMid, ic.pos, liveTarget);
            }
            cinematicYaw = this.slowMoYaw;
            cinematicPitch = this.slowMoPitch;
            cinematicDist = (this.powerRunning && this._power && this._power.cfg.finaleDistUnits) || this.slowMoDist || 0.024;
            this.slowMoFocusPos = cinematicMid.clone();
            stopSubStepsForCinematic = true;
            break;
          }

          if (!ic.decided && (distToLive < 1.0 || (ic.plan && ic.threat.t >= ic.plan.t0 + 0.4 * (ic.plan.t1 - ic.plan.t0)))) this._decideOutcome(ic);
          // Промах: цель уже сбоку или позади — дальше не наводимся. Разворот назад к ней рисовал излом на следе
          if (ic.miss && distToLive < 2.5 && ic.elapsedSim > ic.verticalSec &&
              (liveTarget.x - ic.pos.x) * ic.velDir.x + (liveTarget.y - ic.pos.y) * ic.velDir.y + (liveTarget.z - ic.pos.z) * ic.velDir.z < 0.35 * distToLive) {
            this._missPassed(ic);
            continue;
          }
          // Тамир: цель провалилась к самой земле — захват брошен, перехватчик уходит вверх и подрывается в небе
          if (this._simFxOn() && (ic.system.typeId || ic.system.id) === 'iron-dome' &&
              liveTarget.y < TAMIR_ABORT_ALT_KM * window.KM_TO_UNITS && ic.threat.t > 0.5 &&
              !ic.threat.isCruise && ic.threat.modelType !== 'uav' && ic.threat.modelType !== 'cruise') {
            this._startCoast(ic, 1 + 0.5 * Math.random());
            ic.threat.interceptorLaunched = false;
            ic.threat.noReengage = true;
            ic.threat.ironDomeMissed = true;
            this._log(`ЗАХВАТ СБРОШЕН · ${ic.system.name}`, `«${ic.threat.label}» ниже ${TAMIR_ABORT_ALT_KM} км — перехватчик уведён в небо`, '#f59e0b');
            this._emitThreats();
            continue;
          }
          const aimAt = ic.miss ? ic.aimAt.copy(liveTarget).add(ic.missVec) : liveTarget;

          // Строго физическое касание 3D-корпусов «текстура к текстуре» (без раннего взрыва в пустом воздухе!)
          const touchRadius =
            ic.threat.modelType === 'ballistic' || ic.threat.modelType === 'ghadr' || ic.threat.isStage
              ? 0.00095
              : ic.threat.modelType === 'cruise'
                ? 0.0008
                : 0.00055;

          if (ic.plan) {
            ic.targetPos.copy(ic.plan.end);
            this._flyTamirPlan(ic, liveTarget);
            if (ic.miss && ic.threat.t < ic.plan.t1 && ic.pos.distanceToSquared(prevPos) > 1e-12) ic.velDir.copy(ic.pos).sub(prevPos).normalize();
            if (stepDt > 1e-6) ic.currentSpeedKmS = Math.min(ic.maxSpeedKmS, ic.pos.distanceTo(prevPos) / (window.KM_TO_UNITS * stepDt));
          } else {
          let aimPoint = aimAt;
          let solvedDt = 0;
          if (distToLive > 2.5) {
            const solvedNow = this._solveExactIntercept(
              ic.pos,
              ic.elapsedSim,
              ic.burnPlan || ic.boostSec,
              ic.maxSpeedKmS,
              ic.threat
            );
            aimPoint = solvedNow.point;
            solvedDt = solvedNow.dt;
            if (ic.arc) { ic.arc.tEnd = ic.elapsedSim + solvedNow.dt; ic.arc.goal.copy(aimPoint); }
          } else if (distToLive > touchRadius) {
            // Точное аналитическое упреждение вплоть до самого касания с учётом _ballisticSpeedMod (0 промахов и 0 погонь сзади!)
            const thAccel = this._accelFactor(ic.threat.elapsedSim, ic.threat.boostSec);
            const thMod = this._ballisticSpeedMod(ic.threat, ic.threat.t, (liveTarget.y || 0) / window.KM_TO_UNITS);
            const dTPerSec = (thAccel * thMod) / Math.max(1e-6, ic.threat.durationSec);
            const epsSec = 0.04;
            const thFuture = this._threatPosAt(ic.threat, Math.min(1, ic.threat.t + dTPerSec * epsSec));
            const vT = thFuture.sub(liveTarget).divideScalar(epsSec);
            const thSpeedUnits = vT.length();
            const icSpeedUnits = Math.max(0.05, speedKmS * window.KM_TO_UNITS);
            // Решаем точное квадратное уравнение |rel + vT * t|^2 = (vI * t)^2 для 100% встречного удара нос-в-нос!
            const rel = aimAt.clone().sub(ic.pos);
            const a = vT.lengthSq() - icSpeedUnits * icSpeedUnits;
            const b = 2 * rel.dot(vT);
            const c = rel.lengthSq();
            let tLead = distToLive / Math.max(0.05, icSpeedUnits + thSpeedUnits);
            if (Math.abs(a) > 1e-11) {
              const disc = b * b - 4 * a * c;
              if (disc >= 0) {
                const sqrtD = Math.sqrt(disc);
                const t1 = (-b - sqrtD) / (2 * a);
                const t2 = (-b + sqrtD) / (2 * a);
                const posRoots = [t1, t2].filter((r) => r > 0);
                if (posRoots.length) tLead = Math.min(...posRoots);
              }
            } else if (b < -1e-11) {
              tLead = -c / b;
            }
            aimPoint = aimAt.clone().addScaledVector(vT, Math.min(tLead, 8));
            if (ic.arc && icAccel > 0.99) { ic.arc.tEnd = ic.elapsedSim + tLead; ic.arc.goal.copy(aimPoint); } // на разгоне упреждение неточно
          }
          ic.targetPos.copy(aimPoint);

          const kmUnit = typeof KM_TO_UNITS !== 'undefined' ? KM_TO_UNITS : (window.KM_TO_UNITS || 1);
          const icSidNow = ic.systemId || ic.sid || (ic.system ? (ic.system.typeId || ic.system.id) : '');
          const isStunnerHigh =
            icSidNow === 'davids-sling' &&
            !ic.lowAltitudeMode &&
            (aimPoint.y / kmUnit >= 8 || distToLive > 12 * kmUnit);

          const stunnerTermStart =
            isStunnerHigh && ic.burnPlan && ic.burnPlan.pulses && ic.burnPlan.pulses.length
              ? ic.burnPlan.pulses[ic.burnPlan.pulses.length - 1].from
              : Math.max(ic.verticalSec + 1, ic.duration * 0.72);
          const isStunnerTerminal = isStunnerHigh && ic.elapsedSim >= stunnerTermStart;

          const steerTarget = aimPoint.clone();
          if (isStunnerHigh && !isStunnerTerminal && distToLive > 2.5) {
            const horizDistKm = Math.hypot(aimPoint.x - ic.pos.x, aimPoint.z - ic.pos.z) / kmUnit;
            if (horizDistKm > 5) {
              const uLoft = Math.max(
                0,
                Math.min(1, (ic.elapsedSim - ic.verticalSec) / Math.max(1, stunnerTermStart - ic.verticalSec))
              );
              const loftFactor = Math.pow(Math.max(0, Math.cos(uLoft * Math.PI * 0.5)), 1.6);
              const isStunnerLowTarget = aimPoint.y / kmUnit < 5;
              const loftKm = (isStunnerLowTarget ? Math.min(5, Math.max(2, horizDistKm * 0.08)) : Math.min(11, Math.max(4, horizDistKm * 0.16))) * loftFactor;
              const dsRoom = Math.max(0, Math.min(1, (Math.min(25, aimPoint.y / kmUnit + 2) - ic.pos.y / kmUnit) / 10));
              steerTarget.y += loftKm * dsRoom * kmUnit;
            }
          } else if (icSidNow === 'arrow-2' && !ic.lowAltitudeMode && distToLive > 2.5) {
            const a2TermStart = Math.max(ic.verticalSec + 1.0, Math.min(ic.duration - 3.5, ic.duration * 0.78));
            if (ic.elapsedSim < a2TermStart) {
              const horizDistKm = Math.hypot(aimPoint.x - ic.pos.x, aimPoint.z - ic.pos.z) / kmUnit;
              if (horizDistKm > 8) {
                const uLoft = Math.max(0, Math.min(1, (ic.elapsedSim - ic.verticalSec) / Math.max(1, a2TermStart - ic.verticalSec)));
                const loftFactor = Math.pow(Math.max(0, Math.cos(uLoft * Math.PI * 0.5)), 1.1);
                const a2Room = Math.max(0, Math.min(1, (Math.min(50, aimPoint.y / kmUnit + 3) - ic.pos.y / kmUnit) / 18));
                const loftKm = Math.min(60, Math.max(18, horizDistKm * 0.58)) * loftFactor * a2Room;
                steerTarget.y += loftKm * kmUnit;
              }
            }
          } else if (icSidNow === 'arrow-3' && !ic.lowAltitudeMode && distToLive > 2.5) {
            const horizDistKm = Math.hypot(aimPoint.x - ic.pos.x, aimPoint.z - ic.pos.z) / kmUnit;
            if (horizDistKm > 12 && solvedDt > 1.0) {
              // Эффективный гравитационный загиб с учётом активного разгона и центробежной поправки на высоте 200–350 км
              const gravLoftKm = Math.min(195, 0.5 * 0.0062 * solvedDt * solvedDt);
              // Крутой выход 1-й ступени через плотную атмосферу (0..55 км) с плавным переходом в гравитационную параболу
              const altKm = ic.pos.y / kmUnit;
              const atmoU = Math.max(0, Math.min(1, 1 - altKm / 55));
              const atmoSmooth = atmoU * atmoU * (3 - 2 * atmoU);
              const atmoLoftKm = Math.min(230, horizDistKm * 0.48) * atmoSmooth;
              const ceilRoom = Math.max(0, Math.min(1, (400 - altKm) / 40));
              steerTarget.y += (gravLoftKm + atmoLoftKm) * ceilRoom * kmUnit;
            }
          }

          const desiredDir = steerTarget.sub(ic.pos).normalize();
          const prevDir = (this._icPrevDir || (this._icPrevDir = new THREE.Vector3())).copy(ic.velDir);
          const isA3High = icSidNow === 'arrow-3' && !ic.lowAltitudeMode;
          if (ic.miss && distToLive < 0.15) {
            // у самой цели рули уже не успевают: пролёт по прямой
          } else if (ic.elapsedSim < ic.verticalSec) {
            const u = ic.elapsedSim / Math.max(0.01, ic.verticalSec);
            const easeStart = 0.45;
            const maxBlend = isA3High ? 0.22 : 0.35;
            const blend = u < easeStart ? 0 : Math.pow((u - easeStart) / (1 - easeStart), 1.8) * maxBlend;
            const targetStartDir = ic.launchDir.clone().lerp(desiredDir, blend).normalize();
            ic.velDir.lerp(targetStartDir, Math.min(1, stepDt * 4.0)).normalize();
          } else {
            const climbSpan = isA3High ? 6.5 : 1.8;
            const postClimbT = Math.min(1, (ic.elapsedSim - ic.verticalSec) / climbSpan);
            const smoothClimb = postClimbT * postClimbT * (3 - 2 * postClimbT);
            const turnRate = isStunnerTerminal
              ? Math.min(1, Math.max(0.75, stepDt * 12.0))
              : distToLive < 2.5
                ? Math.max(0.55, smoothClimb)
                : isA3High
                  ? Math.min(1, stepDt * (0.9 + smoothClimb * 2.3))
                  : Math.min(1, stepDt * (1.0 + smoothClimb * 3.2));
            let aimDir = desiredDir;
            if (isA3High && distToLive >= 2.5) {
              const handoffBlend = Math.pow(postClimbT, 1.15);
              const exitStartDir = ic.launchDir.clone().lerp(desiredDir, 0.22).normalize();
              aimDir = exitStartDir.lerp(desiredDir, handoffBlend).normalize();
            }
            ic.velDir.lerp(aimDir, turnRate).normalize();
          }
          if (distToLive > 0.6 && stepUnits > 0) {
            const baseCurve = isStunnerTerminal ? 6.0 : isA3High ? 1.8 : 2.2;
            const maxAng = stepUnits * (baseCurve + 8 * Math.max(0, 1 - (distToLive - 0.6) / 1.0));
            const ang = prevDir.angleTo(ic.velDir);
            if (ang > maxAng) ic.velDir.copy(prevDir.lerp(ic.velDir, maxAng / ang).normalize());
          }
          if (stepUnits > 0) {
            // Двигаем перехватчик строго на stepUnits без телепортации — взрыв ТОЛЬКО в момент физического контакта!
            ic.pos.addScaledVector(ic.velDir, stepUnits);
            // Низковысотный профиль перехвата для близких целей (<= 10 км): не выше 200 м (или высоты самой цели)
            if (ic.lowAltitudeMode && ic.threat.isCruise) {
              const lowCeilY = Math.max(0.2 * window.KM_TO_UNITS, liveTarget.y + 0.04 * window.KM_TO_UNITS);
              // К потолку выходим дугой: набор гаснет заранее, без угла на самом потолке
              const room = (lowCeilY - ic.pos.y) / (0.12 * window.KM_TO_UNITS);
              if (ic.velDir.y > 0 && room < 1) {
                ic.velDir.y *= Math.max(0, 1 - stepUnits * 6 * (1 - Math.max(0, room)));
                if (ic.velDir.lengthSq() > 1e-8) ic.velDir.normalize();
              }
              if (ic.pos.y > lowCeilY) {
                ic.pos.y = lowCeilY;
                if (ic.velDir.y > 0) {
                  ic.velDir.y = 0;
                  if (ic.velDir.lengthSq() > 1e-8) ic.velDir.normalize();
                }
              }
            }
            if (stepDt > 1e-6) {
              const measuredKmS = Math.min(
                ic.maxSpeedKmS,
                ic.pos.distanceTo(prevPos) / (window.KM_TO_UNITS * stepDt)
              );
              ic.currentSpeedKmS = Math.min(
                ic.maxSpeedKmS,
                ic.currentSpeedKmS * 0.65 + measuredKmS * 0.35
              );
            }
          }
          if (Number.isFinite(ic.displaySpeedKmS)) this._updateArrowDisplaySpeed(ic, stepDt);

          }

          // Точный контакт «текстура к текстуре»: проверяем минимальную дистанцию отрезка шага [prevPos -> ic.pos] до цели!
          const seg = ic.pos.clone().sub(prevPos);
          const segLenSq = seg.lengthSq();
          let closestOnSeg = ic.pos;
          if (segLenSq > 1e-12) {
            const proj = Math.max(0, Math.min(1, liveTarget.clone().sub(prevPos).dot(seg) / segLenSq));
            closestOnSeg = prevPos.clone().addScaledVector(seg, proj);
          }
          const hitDist = closestOnSeg.distanceTo(liveTarget);
          if (ic.miss) {
            // Прошёл точку максимального сближения (дальность снова растёт): мимо, цель летит дальше
            const sep = ic.pos.distanceTo(liveTarget);
            if (sep < ic.minSep) ic.minSep = sep;
            if (sep > ic.minSep + 0.002 || (ic.plan && ic.threat.t >= ic.plan.t1)) this._missPassed(ic);
            continue;
          }
          const fuse = this._fuseRange(ic);
          if (hitDist <= Math.max(touchRadius, fuse)) {
            ic.alive = false;
            const impactPoint = closestOnSeg.clone().lerp(liveTarget, 0.5);
            if (fuse > hitDist && ic.threat.alive) {
              // Взрыватель сработал раньше касания: точка подрыва на пути ракеты, ровно в fuse от цели
              impactPoint.copy(closestOnSeg).addScaledVector(ic.velDir, -Math.sqrt(fuse * fuse - hitDist * hitDist) / (ic.velDir.length() || 1));
              const toTarget = liveTarget.clone().sub(impactPoint).normalize(), power = 1 - Math.pow(ic.fuseM / ARROW2_FUSE.lethalM, 2);
              this.spentStages.fragBurst(impactPoint, toTarget, ic.velDir.clone().normalize().multiplyScalar(ic.currentSpeedKmS * window.KM_TO_UNITS), power);
              this._log('ХЕЦ-2 · НЕКОНТАКТНЫЙ ПОДРЫВ', `В ${Math.round(ic.fuseM)} м от цели · поражение осколками`, ic.system.color);
            }
            this._closeTrail(ic, impactPoint);
            this.simGroup.remove(ic.mesh, ic.dot);
            if (ic.flare) this.simGroup.remove(ic.flare);
            if (this.focusedThreatId === ic.id) {
              this.focusedThreatId = null;
              if (ic.threat.alive) this._startHitDolly(ic.threat, true);
            }
            if (ic.threat.alive) {
              if (this.cinematicIntercept && cinematicPair === ic) {
                this.slowMoHoldTimer = 1.65;
                this.slowMoFocusPos = impactPoint.clone();
                stopSubStepsForCinematic = true;
              }
              // Суммарный импульс для формы гало перехвата: направление перехватчика плюс направление цели (только чтение)
              const imp = ic.velDir ? ic.velDir.clone().normalize() : null;
              if (imp && ic.threat.currentPos) {
                const ahead = this._threatPosAt(ic.threat, Math.min(1, ic.threat.t + 0.002)).sub(ic.threat.currentPos);
                if (ahead.lengthSq() > 1e-14) imp.add(ahead.normalize());
              }
              this._killThreat(
                ic.threat,
                impactPoint,
                ic.system.color,
                ic.system.colorHex,
                ic.system.name,
                false,
                imp,
                ic
              );
            } else {
              this._emitThreats();
            }
          }
        }
      }

      this._applyTamirArcs();

      // 1c. Синхронизация визуальных 3D-мешей, точек, шлейфов и фокуса камеры один раз за кадр
      for (const threat of this.threats) {
        if (!threat.alive) continue;
        const pos = threat.currentPos || this._threatPosAt(threat, Math.min(1, threat.t));
        // У стартующих с направляющих нос смотрит вдоль самого пути: шаг от 2 м у пусковой до обычного вдали
        const tangentEps = threat.modelType === 'ballistic' || threat.modelType === 'ghadr' ? 0.00015 : threat.rail ? Math.min(0.005, threat.rail.eps + threat.t * 0.5) : 0.005;
        const nextPos = this._threatPosAt(threat, Math.min(1, threat.t + tangentEps));

        const isFocused = threat.id === this.focusedThreatId;
        const inCinematic = cinematicPair && cinematicPair.threat === threat;
        const camDist = this.camera.position.distanceTo(pos);
        // Показываем 3D-модель только у цели в фокусе или реально близко к камере — далёкие цели остаются точками даже в режиме слежения!
        const show3D = isFocused || inCinematic || camDist < 0.45;
        if (isFocused) focusedPos = pos;

        threat.dot.visible = this.showDots && !show3D;
        threat.dot.position.copy(pos);

        // В режиме без искусственных точек: пока двигатель горит (у РСЗО — первые 5 с, у БР — до отделения ступени), виден огонёк факела!
        if (threat.modelType === 'rocket' && threat.mesh.userData.plumeGroup) {
          threat.mesh.userData.plumeGroup.visible = threat.elapsedSim < 5.0;
        }
        if (threat.flare) {
          // В режиме без искусственных точек у целей нет светящихся маркеров — только честный 3D-масштаб!
          threat.flare.visible = false;
        }

        threat.mesh.visible = !this.showDots || show3D;
        threat.mesh.position.copy(pos);
        const dirVec = nextPos.clone().sub(pos);
        if (Math.hypot(dirVec.x, dirVec.z) < 1e-5 && dirVec.y > 0) {
          // Строго вертикальный старт вверх (без сингулярности lookAt)
          threat.mesh.rotation.set(-Math.PI / 2, 0, 0);
        } else if (dirVec.lengthSq() > 1e-10) {
          threat.mesh.lookAt(nextPos);
          if (threat.rail && threat.rail.roll) threat.mesh.rotateZ(window.FlyerModels.roll(threat));
        }
        // Честный реальный масштаб 1:1 всех угроз в метрах (1 ед. = 4000 м):
        // БПЛА Shahed-136: 3.54 м (0.00027), РСЗО Град: 3.01 м (0.00018), Сумар: 6.48 м (0.00046),
        // Гадр: 15.88 м / БЧ 4.98 м (0.00070), Шахаб-3: 16.38 м / БЧ 4.56 м (0.00089)
        const threatScale =
          threat.modelType === 'uav'
            ? 0.00027
            : threat.modelType === 'rocket'
              ? 0.00018
              : threat.modelType === 'cruise'
                ? 0.00046
                : threat.modelType === 'ghadr'
                  ? 0.00070
                  : threat.modelType === 'ballistic'
                    ? 0.00089
                    : 0.0003;
        threat.mesh.scale.setScalar(threatScale);
        if (threat.mesh.userData.propeller && this.timeScale > 0) {
          threat.mesh.userData.propeller.rotation.z += dt * 42;
        }

        // Реалистичный плазменный шлейф трения при входе БЧ «Гадр» и «Шахаб-3» в атмосферу (<= 30 км)
        if (threat.modelType === 'ballistic' || threat.modelType === 'ghadr') {
          this._updateReentryFX(threat, pos, nextPos, camDist);
        }

        // VFX факела ЖРД и прозрачность шлейфа для «Гадр» / «Шахаб-3» (только визуал, 1 раз за кадр)
        if (threat.modelType === 'ballistic' || threat.modelType === 'ghadr') {
          if (!threat.stageSeparated && threat.alive) this._anchorLiquidPlume(threat, pos, nextPos);
          this._updateBallisticTrailOpacity(threat, pos.y / window.KM_TO_UNITS, simDt);
        }

        // Отделение разгонной ступени с двигателем от боевой части у «Гадр» и «Шахаб-3» на высоте ~80 км
        const curThreatAltKm = pos.y / window.KM_TO_UNITS;
        const peakThreatKm = (threat.peakY || 0) / window.KM_TO_UNITS;
        const sepAltKm = Math.min(80, Math.max(15, peakThreatKm * 0.92));
        if (
          (threat.modelType === 'ballistic' || threat.modelType === 'ghadr') &&
          !threat.stageSeparated &&
          (curThreatAltKm >= sepAltKm || threat.t >= 0.45) &&
          threat.mesh.userData.boosterGroup
        ) {
          threat.stageSeparated = true;
          // Ракета остаётся той же; ступень, газ, нагрев и обломки ведёт отдельный модуль staging3d.js
          this.spentStages.separate(threat, pos, threatScale, simDt);
          const spent = this.spentStages.boosters[this.spentStages.boosters.length - 1];
          this._beginLiquidPlumeCutoff(threat, spent);
          this._stagesListed = -1; // список целей обновится в этом же кадре

          const altKm = Math.max(1, Math.round(pos.y / window.KM_TO_UNITS));
          this._log(
            `⚡ ОТДЕЛЕНИЕ СТУПЕНИ [${threat.label}]`,
            `Двигатель отделён на высоте ~${altKm} км · к цели летит боевая часть`,
            threat.color
          );
          // В Трейлере даём 2.0 с кинематографичного замедления на отделении БЧ от двигателя Гадр / Шахаб-3, и только ПОТОМ вылетает ПВО!
          if (this.trailerRunning && threat === this._trailerThreat) {
            this.stageSlowMoTimer = 2.0;
          }
        }

        const localTagH = Math.max(0.0004, Math.min(10, camDist * (camDist < 0.45 ? 0.014 : 0.022)));
        threat.tag.position.set(pos.x, pos.y + (show3D ? localTagH * 1.15 : dotRadius * 2.4), pos.z);
        threat.tag.scale.set(localTagH * (threat.tag.userData.aspect || 3), localTagH, 1);
        threat.tag.visible = this.showLabels && !isFocused && camDist > 0.01;

        // Обновляем вертикальную проекцию цели на землю (Drop Line)
        if (threat.dropLine) {
          const hiddenRadar = !!(threat.radarDelayT && threat.t < threat.radarDelayT);
          threat.dropLine.visible = !hiddenRadar && pos.y > 0.15;
          if (threat.dropLine.visible) {
            const pAttr = threat.dropLine.geometry.attributes.position;
            pAttr.setXYZ(0, pos.x, pos.y, pos.z);
            pAttr.setXYZ(1, pos.x, 0, pos.z);
            pAttr.needsUpdate = true;
          }
        }
        if (threat.impactMarker) {
          const hiddenRadar = !!(threat.radarDelayT && threat.t < threat.radarDelayT);
          threat.impactMarker.visible = !hiddenRadar;
        }
        if (threat.radarDelayT && threat.t < threat.radarDelayT) {
          threat.dot.visible = false;
          threat.mesh.visible = false;
          threat.tag.visible = false;
        }

        this._updateTrailLine(threat, pos, camDist, 0.055);
      }
      if (this.threats.some((t) => !t.alive)) {
        for (const t of this.threats) if (!t.alive) this._freeVehicle(t);
        this.threats = this.threats.filter((t) => t.alive);
      }

      // Плавное затухание старых шлейфов (Trail Decay: 5.5–6.5 с после пролёта/перехвата)
      if (this.fadingTrails && this.fadingTrails.length) {
        for (let i = this.fadingTrails.length - 1; i >= 0; i--) {
          const ft = this.fadingTrails[i];
          ft.age += dt;
          const rem = Math.max(0, 1 - ft.age / ft.maxAge);
          if (ft.line && ft.line.material) {
            ft.line.material.opacity = ft.initOpacity * rem;
          }
          if (ft.age >= ft.maxAge) {
            if (ft.line) {
              this.trailsGroup.remove(ft.line);
              if (ft.line.geometry) ft.line.geometry.dispose();
              if (ft.line.material) ft.line.material.dispose();
            }
            this.fadingTrails.splice(i, 1);
          }
        }
      }

      // Авто-ускорение (Auto Time-Warp), прогресс-бар и финальный дебрифинг (AAR) для активного сценария
      if (this.scenarioRuntime && !this.scenarioRuntime.completed) {
        const rt = this.scenarioRuntime;
        // Как только запущен первый перехватчик — плавно сбрасываем авто-ускорение 5× обратно до 1×!
        if (rt.useAutoWarp && !rt.warpedDown && this.interceptors.length > 0 && this.timeScale >= 5) {
          rt.warpedDown = true;
          this.setTimeScale(1);
          if (this.callbacks.onTimeScaleAuto) this.callbacks.onTimeScaleAuto(1);
        }
        const pendingCount = (this._simSchedule ? this._simSchedule.length : 0);
        const remaining = this.threats.length + pendingCount;
        const pct = Math.min(100, Math.round((rt.resolvedThreats / Math.max(1, rt.totalThreats)) * 100));
        if (this.callbacks.onScenarioState) {
          this.callbacks.onScenarioState({
            active: true,
            id: rt.id,
            name: rt.name,
            progress: pct,
            remaining,
            total: rt.totalThreats
          });
        }
        if (pendingCount === 0 && this.threats.length === 0 && rt.resolvedThreats > 0) {
          rt.completed = true;
          this._refillAmmo();
          const hostileTotal = Math.max(1, rt.intercepted + rt.cityHits);
          const interceptPct = Math.round((rt.intercepted / hostileTotal) * 100);
          const grade =
            rt.cityHits === 0 && interceptPct >= 95
              ? 'S'
              : interceptPct >= 85 && rt.cityHits <= 2
                ? 'A'
                : interceptPct >= 65
                  ? 'B'
                  : 'C';
          if (this.callbacks.onScenarioComplete) {
            this.callbacks.onScenarioComplete({
              name: rt.name,
              grade,
              interceptPct,
              intercepted: rt.intercepted,
              cityHits: rt.cityHits,
              savedOpenArea: rt.savedOpenArea,
              minInterceptAltKm: Number.isFinite(rt.minInterceptAltKm) ? rt.minInterceptAltKm : null
            });
          }
        }
      }

      // Отработавшие ступени всех ракет (staging3d.js)
      this.spentStages.update(simDt);
      this._updateLiquidPlumes(simDt);
      this._updateVacuumHalos(simDt); // газовое гало «космическая медуза», возраст по simDt
      this._updateExoHalos(simDt); // Тип C: гало высотного перехвата
      this._updateAtmoIntercepts(simDt); // атмосферный перехват
      if (this._stageCam) focusedPos = this._updateStageCam(dt, simDt);
      const stagesNow = this.spentStages.list().length;
      if (stagesNow !== this._stagesListed) {
        this._stagesListed = stagesNow;
        this._emitThreats();
      }

      for (const ic of this.interceptors) {
        if (!ic.alive) continue;
        const pos = ic.pos;
        const nextPos = pos.clone().add(ic.velDir);

        const isFocusedIc = ic.id === this.focusedThreatId;
        if (isFocusedIc) focusedPos = pos;

        const icCamDist = this.camera.position.distanceTo(pos);
        const icShow3D = isFocusedIc || cinematicPair === ic || icCamDist < 0.45;
        ic.dot.visible = this.showDots && !icShow3D;
        ic.dot.position.copy(pos);

        // Реальный свет двигателя перехватчика в небе:
        // При слежении (isFocusedIc), в ближнем 3D-виде (icShow3D), в перехвате и при ускорении ПВО НЕ должно отсвечивать (никакого горящего отблеска у Хец-3 и других ПВО)!
        const icSid = ic.system ? ic.system.typeId || ic.system.id : '';
        const stunnerBurning =
          icSid !== 'davids-sling' ||
          !ic.burnPlan ||
          !ic.burnPlan.pulses ||
          !ic.burnPlan.pulses.length ||
          ic.burnPlan.pulses.some((p) => ic.elapsedSim >= p.from && ic.elapsedSim <= p.to);
        if (ic.flare) {
          const isIronDome = icSid === 'iron-dome';
          const isDavidsSling = icSid === 'davids-sling';
          const isPinpoint = isIronDome || isDavidsSling;
          const fDist = this.camera.position.distanceTo(pos);
          const distKm = fDist / window.KM_TO_UNITS;
          const maxVisibleKm = isIronDome ? 112 : isDavidsSling ? 146 : 120;
          const isAccelerated = this.timeScale > 1.05 || cinematicScale > 1.05;
          const showIcFlare =
            !ic.dot.visible &&
            !isFocusedIc &&
            !icShow3D &&
            cinematicPair !== ic &&
            !isAccelerated &&
            distKm >= 1.5 &&
            distKm < maxVisibleKm;
          ic.flare.visible = showIcFlare && stunnerBurning && !ic.burnout;
          if (showIcFlare) {
            if (ic.velDir && ic.velDir.lengthSq() > 1e-8) {
              const tailOffset = isIronDome ? 0.0005 : isDavidsSling ? 0.0007 : 0.0009;
              ic.flare.position.copy(pos).addScaledVector(ic.velDir, -tailOffset / ic.velDir.length());
            } else {
              ic.flare.position.copy(pos);
            }
            const nearFade = Math.min(1, Math.max(0, (distKm - 1.5) / 0.8));
            if (isPinpoint) {
              const sparkMul = isDavidsSling ? 1.3 : 1.0;
              const rangeRefKm = 100 * sparkMul;
              const fadeTailKm = 12 * sparkMul;
              const tDist = Math.min(1, distKm / rangeRefKm);
              const farFade = Math.max(0, 1 - Math.max(0, distKm - rangeRefKm) / fadeTailKm);
              const angScale = (0.0085 - tDist * 0.0038) * sparkMul;
              const fSize = Math.max(0.0018 * sparkMul, fDist * angScale);
              ic.flare.scale.set(fSize, fSize, 1);
              const baseAlpha = Math.min(0.92, (0.74 - 0.52 * Math.pow(tDist, 0.85)) * sparkMul) * farFade * 0.20;
              ic.flare.material.opacity = baseAlpha * nearFade;
              const gone = Math.min(1, Math.max(0, (distKm - 8) / 42)); // издалека огонёк тает вместе со шлейфом
              ic.flare.scale.multiplyScalar((1 - 0.6 * gone) * Math.min(1, this.camera.fov / 40)); // при приближении пятно не раздувается
              ic.flare.material.opacity *= 1 - gone * gone * (3 - 2 * gone);
            } else {
              const fade = Math.max(0, 1 - distKm / maxVisibleKm);
              const fSize = Math.max(0.003, Math.min(0.24, fDist * 0.0028));
              ic.flare.scale.set(fSize, fSize, 1);
              const gone = Math.min(1, Math.max(0, (distKm - 8) / 42));
              ic.flare.scale.multiplyScalar((1 - 0.6 * gone) * Math.min(1, this.camera.fov / 40));
              ic.flare.material.opacity = (0.08 + fade * 0.18) * nearFade * (1 - 0.9 * gone);
            }
          }
        }

        ic.mesh.visible = !this.showDots || icShow3D;
        ic.mesh.position.copy(pos);
        if (ic.arc && ic.arc.shown) nextPos.copy(pos).add(ic.arc.nose);
        ic.mesh.lookAt(nextPos);
        // Единый честный реальный масштаб перехватчиков (не раздувается при отделении ступеней!)
        const icScale =
          icSid === 'iron-dome'
            ? 0.00018
            : icSid === 'davids-sling'
              ? 0.00024
              : icSid === 'arrow-2'
                ? 0.00030
                : icSid === 'arrow-3'
                  ? 0.00034
                  : ic.fixedScale || 0.00024;
        ic.mesh.scale.setScalar(icScale);

        // 3-ступенчатое разделение «Хец-3»: 1-я ступень (~28 км) → обтекатель + 2-я ступень (~90 км) → Kill Vehicle в космосе!
        const a3 = ic.mesh.userData && ic.mesh.userData.arrow3Stages;
        if (a3) {
          const icAltKm = pos.y / window.KM_TO_UNITS;

          // Этап 1: отделение 1-й стартовой ступени на высоте ~28 км
          if (!ic.stage1Sep && icAltKm >= 28) {
            ic.stage1Sep = true;
            this.spentStages.stageInterceptor(ic, { parts: { 'a3-1': a3.stage1Group }, plume: a3.stage1Plume, next: a3.stage2Plume });
            this._log('⚡ ХЕЦ-3 · ОТДЕЛЕНИЕ 1-Й СТУПЕНИ', `Высота ~${Math.round(icAltKm)} км · запущена 2-я ступень`, ic.system.color);
            if (this.trailerRunning && this.focusedThreatId === ic.id) {
              this.stageSlowMoTimer = 1.5;
            }
          }

          // Этап 2: выход к линии Кармана (~90 км) — сброс 2 створок обтекателя + отделение 2-й ступени → открывается Kill Vehicle!
          if (ic.stage1Sep && !ic.stage2Sep && icAltKm >= 90) {
            ic.stage2Sep = true;
            a3.kvGroup.visible = true;
            this.spentStages.stageInterceptor(ic, {
              shells: { 'a3-fl': a3.fairingLeft, 'a3-fr': a3.fairingRight }, // сначала створки, через 0,9 с — 2-я ступень
              hold: 0.9,
              parts: { 'a3-2': a3.stage2Group },
              plume: a3.stage2Plume,
              recenter: { group: a3.kvGroup, z: -1.78, grow: KV_FOLDED }, // боевой блок плавно сдвигается в центр узла
              ring: true
            });
            this._log('🛰 ХЕЦ-3 · KILL VEHICLE В КОСМОСЕ', `Высота ~${Math.round(icAltKm)} км · обтекатель и 2-я ступень сброшены`, ic.system.color);
            if (this.trailerRunning && this.focusedThreatId === ic.id) {
              this.stageSlowMoTimer = 1.5;
            }
          }

          // Сопло Kill Vehicle остаётся ровным без паразитного покачивания
          if (ic.stage2Sep && a3.kvNozzleGroup) {
            a3.kvNozzleGroup.rotation.set(0, 0, 0);
          }
        }

        // 2-ступенчатое разделение «Хец-2»: на ~20 км 1-я ступень отделяется, 2-я ступень-«игла» летит до цели без сброса обтекателя!
        const a2 = ic.mesh.userData && ic.mesh.userData.arrow2Stages;
        if (a2) {
          const icAltKm = pos.y / window.KM_TO_UNITS;

          if (!ic.stage1Sep && icAltKm >= 12) {
            ic.stage1Sep = true;
            this.spentStages.stageInterceptor(ic, {
              parts: { 'a2-1': a2.stage1Group },
              plume: a2.stage1Plume,
              next: a2.stage2Plume,
              recenter: { group: a2.stage2Group, z: -1.6 } // 2-я ступень-«игла» плавно сдвигается в центр узла
            });
            this._log('⚡ ХЕЦ-2 · ОТДЕЛЕНИЕ 1-Й СТУПЕНИ', `Высота ~${Math.round(icAltKm)} км · к цели летит 2-я ступень-«игла»`, ic.system.color);
          }

          // Топливо 2-й ступени кончилось: факел гаснет за 0,5 с, дальше полёт по инерции, наведение продолжается
          if (ic.stage1Sep && this._simFxOn()) {
            if (!ic.ign2 && a2.stage2Plume.visible) ic.ign2 = ic.elapsedSim;
            if (!ic.burnout && ic.ign2 && ic.elapsedSim > Math.max(ic.boostSec, ic.ign2 + 6)) {
              ic.burnout = ic.elapsedSim;
              ic.plume2 = this.spentStages._opacities(a2.stage2Plume);
              this._log('ХЕЦ-2 · ТОПЛИВО ВЫРАБОТАНО', `Высота ~${Math.round(icAltKm)} км · дальше полёт по инерции, наведение продолжается`, ic.system.color);
            }
            if (ic.burnout && a2.stage2Plume.visible) {
              const left = Math.max(0, 1 - (ic.elapsedSim - ic.burnout) / 0.5);
              ic.plume2.forEach((p) => (p.mat.opacity = p.op * left));
              if (!left) a2.stage2Plume.visible = false;
            }
          }

          if (ic.stage1Sep && a2.s2NozzleGroup) {
            a2.s2NozzleGroup.rotation.set(0, 0, 0);
          }
        }

        // «Станнер»: ускоритель отрабатывает первые секунды и отпадает, дальше разгон продолжает двигатель верхней ступени.
        // Скорость считается по общему расписанию (_makeStunnerPlan) и от отделения не зависит
        const sn = ic.mesh.userData && ic.mesh.userData.stunnerStages;
        if (sn && ic.burnPlan) {
          if (!ic.stage1Sep && ic.elapsedSim >= Math.min(STUNNER_MOTOR.boosterSec, ic.burnPlan.pulses[0].to * 0.4)) {
            ic.stage1Sep = true;
            this.spentStages.stageInterceptor(ic, {
              parts: { 'st-1': sn.stage1Group },
              plume: sn.stage1Plume,
              next: sn.stage2Plume,
              igniteAt: 0.45,
              sparkScale: 0.3,
              recenter: { group: sn.stage2Group, z: -0.95 }
            });
            this._log('⚡ СТАННЕР · ОТДЕЛЕНИЕ УСКОРИТЕЛЯ', `Высота ~${(pos.y / window.KM_TO_UNITS).toFixed(1)} км · к цели летит 2-я ступень`, ic.system.color);
          }
          if (ic.stage1Sep && !sn.stage1Group.visible) {
            sn.stage2Fins.scale.setScalar(sn.stage2Fins.visible ? Math.min(1, sn.stage2Fins.scale.x + simDt * 3) : 0.3);
            sn.stage2Fins.visible = true;
            if (sn.stage2Plume && ic.elapsedSim > ic.burnPlan.pulses[0].to) sn.stage2Plume.visible = stunnerBurning;
          }
        }

        if (ic.pipMarker) {
          ic.pipMarker.position.copy(ic.targetPos);
          ic.pipMarker.rotation.y += dt * 2.4;
          const pipDist = this.camera.position.distanceTo(ic.targetPos);
          const pipS = Math.max(0.08, Math.min(5.5, pipDist * 0.012));
          ic.pipMarker.scale.setScalar(pipS);
        }
        this._updateTrailLine(ic, pos, icCamDist, 0.045);
      }
      this.solidPlume.update(simDt);
      if (this.interceptors.some((i) => !i.alive)) {
        for (const i of this.interceptors) if (!i.alive) this._freeVehicle(i);
        this.interceptors = this.interceptors.filter((i) => i.alive);
      }

      // 2. Теперь ставим камеру строго по свежей позиции цели, перехватчика или кинематографичной смотровой точки сбоку!
      if (this._followGlide && focusedPos) {
        const g = this._followGlide;
        if (g.fromState) {
          g.off.sub(focusedPos); // в off лежал прежний центр кадра
          g.fromState = false;
        }
        g.age += dt;
        const k = Math.min(1, g.age / 1.4);
        focusedPos = focusedPos.clone().addScaledVector(g.off, 1 - k * k * (3 - 2 * k));
        if (k >= 1) this._followGlide = null;
      }
      // «Power»: перехват снимается штатным ракурсом замедленного перехвата; подлёт заранее сведён к нему,
      // после удара — только отъезд назад (_stepExoDolly)
      // «Power»: центр кадра на переезде — от БЧ к точке встречи тем же весом, что угол и дистанция;
      // в кинокадре — та же точка встречи (после входа она больше не пересчитывается)
      if (this.powerRunning && this._power.meet) {
        const P = this._power;
        if (cinematicActive && cinematicMid) {
          // На входе в кинокадр точка встречи уточняется по фактическим позициям (ракеты в 144 м) и замирает
          if (!P.meetFrozen) {
            const pth = P.th;
            const pic = this.interceptors.find((i) => i.alive && i.threat === pth);
            if (pic && pic.targetPos && pic.targetPos.distanceTo(cinematicMid) < 0.1) {
              P.meet.copy(pic.targetPos);
            } else if (pic && pth.alive && pth.currentPos) {
              const vT = Math.max(0.1, pth.currentSpeedKmS || 0);
              const vI = Math.max(0.1, pic.currentSpeedKmS || 0);
              P.meet.copy(pic.pos).sub(pth.currentPos).multiplyScalar(vT / (vT + vI)).add(pth.currentPos);
            }
            P.meetFrozen = true;
          }
          cinematicMid = P.meet;
        }
      }
      // Пользователь взялся за камеру в замедлении — автокамера больше не вмешивается в угол и дистанцию
      if (cinematicActive && this.dragMode && !this.powerRunning && !this.trailerRunning) this.slowMoUserAim = true;
      if (this.slowMoUserAim && cinematicActive) {
        cinematicYaw = null;
        cinematicDist = null;
      }
      if (cinematicActive && cinematicYaw !== null && !this.powerRunning && !this.trailerRunning) {
        this.slowMoYaw += SIM_SLOWMO_FX_CONFIG.viewDriftRadSec * dt;
        cinematicYaw = this.slowMoYaw;
      }
      const activeCamFocus = cinematicMid || focusedPos;
      if (!(cinematicActive && cinematicMid)) this._cinPrevFocusOk = false;
      if (activeCamFocus) {
        this.targetCam.targetX = activeCamFocus.x;
        this.targetCam.targetY = activeCamFocus.y;
        this.targetCam.targetZ = activeCamFocus.z;
        if (cinematicActive && cinematicMid) {
          // Плавно переносим камеру на боковую смотровую точку (если уже близко — мягкая доводка, если далеко — мгновенный перенос!)
          const cinGap = Math.hypot(
            activeCamFocus.x - this.camState.targetX,
            activeCamFocus.y - this.camState.targetY,
            activeCamFocus.z - this.camState.targetZ
          );
          // Центр кадра едет вместе с фокусом (боеголовка/середина пары): сглаживается только смещение, а не само
          // движение цели — иначе на входе в замедление цель на кадр уходит к краю экрана и потом «доползает» назад
          const pf = this._cinPrevFocus || (this._cinPrevFocus = new THREE.Vector3());
          if (this._cinPrevFocusOk) {
            const mx = activeCamFocus.x - pf.x;
            const my = activeCamFocus.y - pf.y;
            const mz = activeCamFocus.z - pf.z;
            // Кинокадр переключился на другую пару: перелёт, а не рывок
            if (mx * mx + my * my + mz * mz > 0.008 * 0.008) this._startCamBlend(SIM_SLOWMO_FX_CONFIG.camInSec);
            if (mx * mx + my * my + mz * mz < 0.01) {
              this.camState.targetX += mx;
              this.camState.targetY += my;
              this.camState.targetZ += mz;
            }
          }
          pf.copy(activeCamFocus);
          const wasCinPrev = !!this._cinPrevFocusOk;
          this._cinPrevFocusOk = true;
          if (!wasCinPrev) { // высотный перехват «Хец»: до удара ~3 с, вход в ракурс длиннее и мягче
            const cs = cinematicPair && cinematicPair.system;
            this._cinExo = !!cs && this._useGameHalo(cs.typeId || cs.id, activeCamFocus.y / window.KM_TO_UNITS);
          }
          // «Power»: вход в смотровую точку — склейка (первый кадр ставится сразу), дальше камера неподвижна
          if (cinGap < 0.65 && !(this.powerRunning && !wasCinPrev)) {
            // Вход в боковой ракурс: угол и дистанция — критически демпфированной пружиной (разгон и торможение
            // поворота без рывка в первые кадры), центр — мягкой доводкой; движение самой цели уже учтено выше
            const cDamp = this.powerRunning ? 1 : 1 - Math.exp(-3.5 * dt);
            const sv = this._cinVel || (this._cinVel = { y: 0, p: 0, d: 0, tx: 0, ty: 0, tz: 0 });
            if (!wasCinPrev) { sv.y = 0; sv.p = 0; sv.d = 0; sv.tx = 0; sv.ty = 0; sv.tz = 0; }
            const kS = this.powerRunning || this.trailerRunning ? 4 : this._cinExo ? SIM_SLOWMO_FX_CONFIG.camInExoSpring : 6;
            if (this._cinExo) { // центр кадра — той же пружиной: трогается с нулевой скорости, без толчка в первом кадре
              sv.tx += (kS * kS * (activeCamFocus.x - this.camState.targetX) - 2 * kS * sv.tx) * dt;
              sv.ty += (kS * kS * (activeCamFocus.y - this.camState.targetY) - 2 * kS * sv.ty) * dt;
              sv.tz += (kS * kS * (activeCamFocus.z - this.camState.targetZ) - 2 * kS * sv.tz) * dt;
              this.camState.targetX += sv.tx * dt;
              this.camState.targetY += sv.ty * dt;
              this.camState.targetZ += sv.tz * dt;
            } else {
              this.camState.targetX += (activeCamFocus.x - this.camState.targetX) * cDamp;
              this.camState.targetY += (activeCamFocus.y - this.camState.targetY) * cDamp;
              this.camState.targetZ += (activeCamFocus.z - this.camState.targetZ) * cDamp;
            }
            if (cinematicDist !== null) {
              sv.d += (kS * kS * (cinematicDist - this.camState.distance) - 2 * kS * sv.d) * dt;
              this.camState.distance += sv.d * dt;
              this.targetCam.distance = this.camState.distance;
            }
            if (cinematicYaw !== null && !this.dragMode) {
              let dY = ((cinematicYaw - this.camState.yaw + Math.PI) % (Math.PI * 2)) - Math.PI;
              if (dY < -Math.PI) dY += Math.PI * 2;
              sv.y += (kS * kS * dY - 2 * kS * sv.y) * dt;
              sv.p += (kS * kS * (cinematicPitch - this.camState.pitch) - 2 * kS * sv.p) * dt;
              this.camState.yaw += sv.y * dt;
              this.camState.pitch += sv.p * dt;
              this.targetCam.yaw = this.camState.yaw;
              this.targetCam.pitch = this.camState.pitch;
            }
          } else {
            if (!wasCinPrev) this._startCamBlend(this._cinExo ? SIM_SLOWMO_FX_CONFIG.camInExoSec : SIM_SLOWMO_FX_CONFIG.camInSec, this._cinExo);
            this.camState.targetX = activeCamFocus.x;
            this.camState.targetY = activeCamFocus.y;
            this.camState.targetZ = activeCamFocus.z;
            if (cinematicDist !== null) {
              this.targetCam.distance = cinematicDist;
              this.camState.distance = cinematicDist;
            }
            if (cinematicYaw !== null && !this.dragMode) {
              this.targetCam.yaw = cinematicYaw;
              this.targetCam.pitch = cinematicPitch;
              this.camState.yaw = cinematicYaw;
              this.camState.pitch = cinematicPitch;
            }
          }
        } else if (this.camState.distance < 2.5 || this.powerRunning) {
          this.camState.targetX = activeCamFocus.x;
          this.camState.targetY = activeCamFocus.y;
          this.camState.targetZ = activeCamFocus.z;
        } else {
          this.camState.targetX += (this.targetCam.targetX - this.camState.targetX) * damp;
          this.camState.targetY += (this.targetCam.targetY - this.camState.targetY) * damp;
          this.camState.targetZ += (this.targetCam.targetZ - this.camState.targetZ) * damp;
        }
      } else {
        this.camState.targetX += (this.targetCam.targetX - this.camState.targetX) * damp;
        this.camState.targetY += (this.targetCam.targetY - this.camState.targetY) * damp;
        this.camState.targetZ += (this.targetCam.targetZ - this.camState.targetZ) * damp;
      }

      if (this.power4 && this.power4.active) this.power4.update(simDt);
      // звук всех ударов о землю: замедленная съёмка (кроме Power и трейлера) — сразу, как у перехватов
      const slow = !this.powerRunning && !this.trailerRunning && dt > 1e-6 && simDt > 0 && simDt / dt < 0.99;
      if (this.groundImpact) this.groundImpact.update(simDt, this.camera, window.SMOKE_WIND_CONFIG.baseMs, this._impactListen, slow);
      if (this.uavExplosion) this.uavExplosion.update(simDt, this.camera, window.SMOKE_WIND_CONFIG.baseMs);
      if (this.cruiseExplosion) this.cruiseExplosion.update(simDt, this.camera, window.SMOKE_WIND_CONFIG.baseMs);
      if (this.ghadrExplosion) this.ghadrExplosion.update(simDt, this.camera, window.SMOKE_WIND_CONFIG.baseMs);
      if (this.ballisticExplosion) this.ballisticExplosion.update(simDt, this.camera, window.SMOKE_WIND_CONFIG.baseMs);
      if (this.gradExplosion) this.gradExplosion.update(simDt, this.camera, window.SMOKE_WIND_CONFIG.baseMs);
      if (this.stageImpact) this.stageImpact.update(simDt, this.camera, window.SMOKE_WIND_CONFIG.baseMs);
      if (this.uavImpactAudio) this.uavImpactAudio.update(simDt, this._uavImpactListen, this._soundDistM, slow);
      if (this.cruiseImpactAudio) this.cruiseImpactAudio.update(simDt, this._cruiseImpactListen, this._soundDistM, slow);
      if (this.ballisticImpactAudio) this.ballisticImpactAudio.update(simDt, this._ballisticImpactListen, this._soundDistM, slow);
      if (this.stageImpactAudio) this.stageImpactAudio.update(simDt, this._stageImpactListen, this._soundDistM, slow);
      const booms = this.pendingBooms;
      if (booms && booms.length && simDt > 0) {
        for (let i = booms.length - 1; i >= 0; i--) {
          const b = booms[i];
          b.age += simDt;
          if (slow || b.age * 0.34 >= this.camera.position.distanceTo(b.pos) / window.KM_TO_UNITS || b.age > 600) this._playInterceptExplosionSound(booms.splice(i, 1)[0].pos, true);
        }
      }

      if (this._lookOn) {
        if (activeCamFocus || this.targetCam !== this._lookTC || !this._canLookInPlace() || this.autoRotate || this.menuIdleOrbit) {
          this._lookOn = false;
        } else {
          this._applyLookAnchor(this.targetCam);
          this._applyLookAnchor(this.camState);
        }
      }
      const { yaw, pitch, distance: curDist, targetX, targetY, targetZ } = this._blendedCam(dt);
      const horiz = curDist * Math.cos(pitch);
      const camX = targetX + Math.sin(yaw) * horiz;
      const camZ = targetZ + Math.cos(yaw) * horiz;
      const terrainAtTarget = this.getTerrainY(targetX, targetZ);
      const terrainAtCam = this.getTerrainY(camX, camZ);
      const baseTargetY = Math.max(targetY, terrainAtTarget);
      const rawCamY = baseTargetY + curDist * Math.sin(pitch);
      // Камера гарантированно минимум на 0.0038 (~15 м) выше рельефа, чтобы НИКОГДА не проваливаться под полигоны склонов гор, но всегда чётко смотреть на ПУ!
      const minCamY = terrainAtCam + Math.max(0.0038, Math.min(0.18, curDist * 0.08));
      let camY = rawCamY;
      let lookY = baseTargetY;
      if (rawCamY < minCamY) {
        camY = minCamY;
        if (pitch < 0) {
          lookY = Math.max(terrainAtTarget, camY - curDist * Math.sin(pitch));
        }
      }

      if (this._lookOn) {
        // Осмотр с места: позиция ровно та, что была при нажатии (без пересчёта через точку взгляда — дельта 0)
        this.camera.position.copy(this._lookP);
        this.camera.lookAt(targetX, targetY, targetZ);
      } else {
        const maxY = CAMERA_CONTROL_CONFIG.maxAltKm * window.KM_TO_UNITS;
        const posY = Math.max(camY, terrainAtCam + this.camCtl.minAltKm * window.KM_TO_UNITS);
        // Потолок высоты: точка взгляда опускается вместе с камерой, иначе взгляд сам запрокидывался бы вверх
        const over = Math.max(0, posY - maxY);
        if (over > 0) {
          this.camState.targetY -= over;
          this.targetCam.targetY -= over;
        }
        this.camera.position.set(camX, posY - over, camZ);
        this.camera.lookAt(targetX, lookY - over, targetZ);
      }
      if (this.groundImpact) this.groundImpact.shake(this.camera, simDt);
      if (this.ghadrExplosion) this.ghadrExplosion.shake(this.camera, simDt);
      if (this.ballisticExplosion) this.ballisticExplosion.shake(this.camera, simDt);
      this.spentStages.draw();
      this._drawVacuumHalos();
      this._drawExoHalos();
      this._drawAtmoIntercepts();
      if (this.blastView) this.blastView.prepare();
      this._drawLiquidPlumes();
      this.solidPlume.draw();

      // Центр сферы атмосферы — строго под камерой. Под точкой взгляда (она бывает за тысячи км) сфера у горизонта
      // уходила под карту, и её край рисовал над горизонтом лишнюю дугу
      if (this.atmosphereMesh && this.atmosphereUniforms && this.showAtmosphere) {
        const ax = this.camera.position.x;
        const ay = -this.atmoEarthRadius;
        const az = this.camera.position.z;
        this.atmosphereMesh.position.set(ax, ay, az);
        this.atmosphereUniforms.uSphereCenter.value.set(ax, ay, az);
        this.atmosphereUniforms.uCamDist.value = curDist;
      }

      // Высота камеры над уровнем моря для дымки (км)
      HAZE_UNIFORMS.uHazeCamAltKm.value = Math.max(0, this.camera.position.y) * 4.0;
      HAZE_UNIFORMS.uHazeCamPos.value.copy(this.camera.position);
      HAZE_UNIFORMS.uHazeAgl.value = Math.max(0, this.camera.position.y - (this.showTerrain3D ? this.getTerrainY(this.camera.position.x, this.camera.position.z) : 0));
      HAZE_UNIFORMS.uSeaTime.value = (performance.now() / 1000) % 1000;
      // Ближайшие к камере площадки; издалека сдвиг карты на несколько метров не виден
      const cp = this.camera.position;
      const padD = (s) => { const e = s.unitGroup.matrixWorld.elements; return Math.hypot(e[12] - cp.x, cp.y - e[13], e[14] - cp.z); };
      const pads = this.systems.filter((s) => s.unitGroup && s.unitGroup.parent && padD(s) < 6).sort((a, b) => padD(a) - padD(b));
      let padN = 0;
      for (const s of pads.slice(0, PAD_SLOTS.value.length)) {
        const e = s.unitGroup.matrixWorld.elements;
        PAD_SLOTS.value[padN++].set(e[12], s.unitGroup.parent.position.y, e[14], 1);
      }
      while (padN < PAD_SLOTS.value.length) PAD_SLOTS.value[padN++].w = 0;

      // Обновляем объёмные 3D-облака (дрейф по ветру и мягкое рассеивание в упор)
      this._updateClouds3D(dt, simDt);

      // Обновляем событийный режиссёр трейлера (если запущен)
      if (this.trailerRunning) {
        this._updateTrailer(dt);
      }

      if (this.ambient) this.ambient.update(dt, dt > 1e-6 ? simDt / dt : 0, this.camera.position, window.KM_TO_UNITS, this.soundEnabled);

      // Обновляем пространственный звук двигателей «Гадр» и «Шахаб-3» с затуханием от расстояния до камеры
      this._updateBallisticAudio(simDt);
      this._updatePlumeAudio(simDt, dt > 1e-6 ? simDt / dt : 0);
      this._followSounds(); // играющие взрывы тише с удалением камеры
      // Фронты ударных волн растут только от simDt: пауза замораживает и их
      if (this.interceptAudio && this.soundEnabled) this.interceptAudio.update(simDt, this.camera, window.KM_TO_UNITS, dt > 1e-6 ? simDt / dt : 0,
        !!(this.powerRunning && this._power && this._power.phase === 'INTERCEPT_SLOWMO_FINALE')); // остальные замедления видны по самому темпу

      // Динамическая подгрузка чётких тайлов с учётом реальной высоты камеры НАД РЕЛЬЕФОМ (100% одинаковая прорисовка в обычном режиме и в Трейлере!)
      const fastChase = !!(this.focusedThreatId && cinematicScale > 6.0);
      if (this.time - this.lastTileCheck > 0.10) {
        this.lastTileCheck = this.time;
        const camAltAboveTerrain = Math.max(0, this.camera.position.y - terrainAtCam);
        const groundDist =
          camAltAboveTerrain < 0.05 && distance <= 8
            ? distance
            : Math.max(distance, camAltAboveTerrain * 1.8);
        this._updateDynamicTiles(groundDist, fastChase);
      }

      if (!this._firstDraw) { /* сначала карта */ }
      else if (this._warmMesh || this._warmQueue.length || this._warmModels.length) this._prewarmModels();
      else if (!this._blastsWarm) { this._blastsWarm = true; this._warmBlasts(); } // шейдеры взрывов собираются заранее, чтобы первый удар о землю не замирал
      else if (this._warmLeft !== 0 && (this._blastsReady() || this._warmLate())) this._warmDraws();
      this._runTileJobs();
      if (this._mapReady && this._firstDraw && ((!this._tileInFlight && !this._tileQueue.length) || this.threats.length || performance.now() - this._firstDraw > 8000)) { this._mapReady(); this._mapReady = null; }
      this._hideTinyModels();
      if (this.borderGroup && this.borderGroup.visible) {
        const film = !!(this.powerRunning || this.trailerRunning || (this.power4 && this.power4.active)); // в роликах границы прежние, тонкие
        for (const l of this.borderOutline) l.visible = !!l.userData.film === film;
      }
      window.Shahab3Model.reload(this, dt);
      window.FlyerModels.update(this, dt, simDt);

      // Быстрое проявление загруженных тайлов без пауз и вспышек
      const fadeStep = dt * 16.0;
      const reliefFadeStep = Math.min(0.25, dt * 3.5);
      [
        this.baseGroup4,
        this.baseGroup5,
        this.labelGroup5,
        this.midBaseGroup,
        this.dynamicBaseGroup,
        this.israelPinnedGroup,
        this.detailBaseGroup,
        this.dynamicLabelGroup
      ].forEach((grp) => {
        for (const m of grp.children) {
          const ud = m.material && m.material.userData;
          if (ud && ud.loaded && m.material.opacity < ud.targetOpacity) {
            m.material.opacity = Math.min(ud.targetOpacity, m.material.opacity + (ud.is3DRelief ? reliefFadeStep : fadeStep));
          }
        }
      });

      this._cleanupRetiredTiles(this.detailTiles, this.detailBaseGroup, null);
      this._cleanupRetiredTiles(this.dynamicTiles, this.dynamicBaseGroup, this.dynamicLabelGroup);
      this._cleanupRetiredTiles(this.midTiles, this.midBaseGroup, null);
      this._hideCoveredTiles();

      // Живое обновление текущей скорости и высоты в карточке слежения (~6 раз в секунду)
      if (this.focusedThreatId && this.time - this.lastTelemetryPush > 0.16) {
        this.lastTelemetryPush = this.time;
        this._emitThreats();
      } else if (this.threats.length + this.interceptors.length !== this._emittedCount) {
        this._emitThreats(); // часть целей убирается без оповещения: без этого они «висят» в списке после боя
      }

      // Постоянный плавный экранный размер подписей ПВО (без скачков и всегда видимы даже при слежении)
      const worldPos = new THREE.Vector3();
      Object.values(this.domeObjects).forEach(({ group, label, sys }) => {
        if (!group.visible || !this.showLabels) {
          label.visible = false;
          return;
        }
        label.getWorldPosition(worldPos);
        const distToCam = Math.max(0.5, this.camera.position.distanceTo(worldPos));
        label.visible = true;
        label.material.opacity = sys.id === this.selectedSystemId ? 0.92 : 0.72;
        const labelH = distToCam * 0.022;
        label.scale.set(labelH * (label.userData.aspect || 2.8), labelH, 1);
      });

      // Адаптивный размер подписей тактических маркеров точек ПВО (кнопка «📍 ПВО»)
      if (this.showBatteryMarkers && this.batteryMarkers) {
        Object.values(this.batteryMarkers).forEach(({ group, label, sys }) => {
          // метка стоит на самой установке, на уровне земли под ней (а не висит на общей высоте)
          const lp = sys.launcherPos;
          if (lp) group.position.set(lp.x, lp.y - 0.003, lp.z);
          this._placeUnitMarker(group, label, sys.unitGroup);
        });
      }

      // Адаптивный размер подписей маркеров пусковых установок угроз (кнопка «🎯 ПУ»)
      if (this.showThreatLauncherMarkers && this.threatLauncherMarkers) {
        this.threatLauncherMarkers.forEach(({ group, label, launcher }) => {
          if (launcher.basePos) group.position.copy(launcher.basePos);
          this._placeUnitMarker(group, label, launcher.root);
        });
      }

      // Лазеры и взрывы тоже замирают на паузе и замедляются при 0.1× / 0.01×
      if (this.timeScale > 0) {
        const fxDt = dt * Math.min(1, Math.max(0.01, cinematicScale));
        for (const l of this.lasers) {
          l.life -= fxDt;
          l.line.material.opacity = Math.max(0, l.life / l.maxLife);
          if (l.life <= 0) this.simGroup.remove(l.line);
        }
        this.lasers = this.lasers.filter((l) => l.life > 0);

        for (const ex of this.explosions) {
          ex.life -= fxDt * 1.1;
          const p = 1 - ex.life;
          const sc = 0.5 + p * ex.maxScale;
          ex.ring.scale.set(sc, sc, sc);
          ex.ring.lookAt(this.camera.position);
          ex.ring.material.opacity = Math.max(0, ex.life);
          if (ex.life <= 0) this.simGroup.remove(ex.ring);
        }
        this.explosions = this.explosions.filter((e) => e.life > 0);

        // Обновление объёмных частиц вспышек, искр и дыма
        const pxUnit = this._viewH / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
        for (const pt of this.particles) {
          pt.life -= fxDt;
          if (pt.life <= 0) {
            this.simGroup.remove(pt.sprite);
            pt.sprite.material.dispose();
            continue;
          }
          const prog = 1 - pt.life / pt.maxLife;
          pt.sprite.position.addScaledVector(pt.vel, fxDt);
          pt.vel.multiplyScalar(Math.pow(pt.drag, fxDt * 60));
          const sc = pt.startScale + (pt.endScale - pt.startScale) * Math.pow(prog, 0.7);
          pt.sprite.scale.setScalar(sc);
          pt.sprite.visible = sc * pxUnit > 0.35 * this.camera.position.distanceTo(pt.sprite.position); // меньше трети пикселя не рисуем
          pt.sprite.material.opacity = pt.startOpacity * Math.pow(1 - prog, 1.4);
        }
        this.particles = this.particles.filter((p) => p.life > 0);

        // Плавное догорание атмосферных шлейфов после перехвата / падения БЧ
        for (const fw of this.fadingWakes) {
          fw.life -= fxDt;
          if (fw.life <= 0) {
            this.simGroup.remove(fw.ribbonMesh, fw.coreLine);
            if (fw.smokeMesh) {
              this.simGroup.remove(fw.smokeMesh);
              fw.smokeGeo.dispose();
              fw.smokeMat.dispose();
            }
            fw.ribbonGeo.dispose();
            fw.ribbonMat.dispose();
            fw.lineGeo.dispose();
            fw.lineMat.dispose();
            continue;
          }
          const frac = fw.life / fw.maxLife;
          fw.ribbonMat.opacity = fw.startRibbonOp * frac * frac;
          if (fw.smokeMat) fw.smokeMat.opacity = fw.startSmokeOp * frac;
          fw.lineMat.opacity = fw.startLineOp * frac * frac;
        }
        this.fadingWakes = this.fadingWakes.filter((w) => w.life > 0);
      } else {
        for (const ex of this.explosions) {
          ex.ring.lookAt(this.camera.position);
        }
      }
    }

    // Телефон: если кадры идут медленнее ~30 в секунду, разрешение рендера снижается ступенями (интерфейс остаётся чётким)
    _adaptResolution(dt) {
      if (document.hidden || dt <= 0) return;
      this._frameAvg = (this._frameAvg || 0.02) * 0.97 + dt * 0.03;
      this._frameCount = (this._frameCount || 0) + 1;
      if (this._frameCount < 150) return;
      if (this._frameAvg > 0.034 && this._pixelRatio > 1) {
        this._pixelRatio = Math.max(1, this._pixelRatio - 0.25);
        this.renderer.setPixelRatio(this._pixelRatio);
        this._resize();
        this._frameCount = 0;
        this._frameAvg = 0.02;
      }
    }

    _loop(ts) {
      requestAnimationFrame(this._loop); // первым: ошибка в одном кадре не останавливает картинку навсегда
      const dt = Math.min(0.05, Math.max(0, (ts - this.lastTs) / 1000));
      this.lastTs = ts;
      this._update(dt);
      if (!this._firstFrameReady()) return;
      this.renderer.render(this.scene, this.camera);
      if (this.filmGrain) this.filmGrain.draw(); // film-grain.js, по умолчанию выключено
      if (this.touchUi) this._adaptResolution(dt);
    }
  }

  window.DefenseEngine3D = DefenseEngine3D;
})();
