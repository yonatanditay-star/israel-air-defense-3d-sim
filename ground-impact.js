// Попадание РСЗО («Град», 122 мм) в землю: вспышка, выброс грунта, пылевое кольцо, дымовой столб и звук с задержкой.
// Всё рисуется одним вызовом из заранее выделенных буферов, время — только simDt; на кадр меняется лишь uClock.
(function () {
  const CFG = {
    // РАЗМЕР ВЗРЫВА: все метры ниже умножаются на это число. 0,47 — под заряд «Града» 6,4 кг:
    // верх дыма около 12 м на 1-й секунде, 18 м на 3-й, 30 м на 8-й; огненный шар около 8 м
    size: 0.47,
    pool: 40, // мест в кольце: у каждого удара свой меш, поэтому дальние рисуются раньше ближних
    maxAlive: 32, // сверх этого самое старое плавно тает за fadeSec и освобождает место
    fadeSec: 4,
    clods: 110, jets: 130, ring: 72, puffs: 20, wisps: 140, puffMaxM: 15, // частиц на попадание (плюс вспышка, пятно света и диск кольца)
    lifeSec: 20, // такт роста: за него клубы набирают форму
    columnLifeSec: [45, 90], // основной столб тает до нуля за это время
    smolderChance: 0.35, smolderSec: [90, 180], smolder: 36, // тлеющий дымок из воронки
    flashSec: 0.12, flashRadiusM: 8.5, // ядро диаметром 17 м
    waveSec: 0.36, waveRadiusM: [45, 65], waveAlpha: 0.24, // воздушная ударная волна
    glowSec: 0.16, glowRadiusM: 52,
    // Дым, фаза 1: клубы летят полусферой (азимут 360°, угол к земле elevDeg) и тормозят о воздух: путь = v·τ·(1 − e^(−t/τ))
    burstMs: [28, 45], elevDeg: [10, 80], dragSec: 0.4, // τ = 0,4 с → коэффициент торможения 2,5 1/с
    // фаза 2: горячие клубы всплывают со скоростью riseMs и остывают за coolSec, холодная пыль у земли почти стоит и оседает
    denseSec: 6, coreAlpha: 0.95, shellAlpha: 0.85, // плотность дыма: ядро и пыльная оболочка
    riseMs: [5.2, 7], coolSec: 7.5, riseFromSec: 0.5,
    windGround: 0.15, windTop: 0.6, windFromM: 12, // доля ветра и добавка на 60 м; у самой земли ветра нет, полная сила с windFromM
    ringDiameterM: [46, 55], ringSec: 0.9, skirtSec: [6, 11], // пылевая юбка: стелется по земле и оседает
    soundMs: 343, hearM: 35000, maxVoices: 16,
    drive: [1, 1.15, 1.05], // подобрано замером: на слух вровень с перехватом (порядок files)
    sparks: 25, sparkMin: 15, // искры от удара о бетон и корпус
    scars: 64, scarDiameterM: [6, 8], // следы гари на земле (кольцевой буфер)
    innerSec: 0.32, // подсветка дыма изнутри
    tiltDeg: [5, 15], // наклон выброса по направлению падения
    shakeM: 1200, shakeSec: [0.2, 0.35], shakeRad: 0, // тряска камеры выключена (выглядела игровой); 0.012 — вернуть
    bakeCount: 4, bakeSec: 2.6, // вариации запечённого звука удара
    // взрывы собраны из записей: меньше баса, резкий удар, короткий раскат; авторы — в «Справке» и ASSETS.md.
    // 4a, 4c: KVV_Audio, CC BY-NC 4.0; 6: CGEffex, CC BY 4.0. Пока не загрузились, звучит запечённый звук
    files: ['./audio/grad_blast.wav?v=2'] // резкий сухой треск: подрывы CGEffex, KVV_Audio и SoundFX.studio вместе
  };
  const SORT = CFG.ring + CFG.puffs + CFG.wisps; // клубы, которые рисуются от дальних к ближним
  const SW = 12; // чисел на клуб в черновике
  const PER = CFG.clods + CFG.jets + CFG.ring + CFG.puffs + CFG.wisps + 5 + CFG.sparks + CFG.smolder;
  const M = 1 / 4000; // метр в единицах сцены (1 ед. = 4 км)

  const VERT = `
    attribute vec3 iPos, iVel;
    attribute vec4 iA; // рождение, жизнь, тип, случайное
    attribute vec2 iSize; // начальный и конечный радиус, м
    attribute vec4 iDir; // наклон по x и z, скорость подъёма, время удара
    uniform float uClock, uFlashAtt;
    uniform vec3 uWind;
    varying vec2 vUv;
    varying vec4 vInfo; // возраст в долях жизни, тип, случайное, возраст в секундах
    varying vec2 vSoft; // высота точки над землёй и мягкость у земли, м
    varying float vInner; // свет детонации изнутри
    varying float vPuff;
    varying float vRad; // радиус клуба, м: рельеф держит размер в метрах и не растягивается
    varying float vSide; // место клуба в облаке: 1 — сторона Солнца, −1 — тень
    uniform vec3 uSunDir;
    #include <common>
    #include <logdepthbuf_pars_vertex>
    const float SIZE = ${CFG.size.toFixed(3)};
    const float U = ${(M * CFG.size).toFixed(10)}; // метр частиц: с учётом размера взрыва
    // ветер у земли: ноль в центре воронки, плавно до полной силы на высоте windFromM
    float windAt(float h) { return smoothstep(0.0, ${CFG.windFromM.toFixed(1)}, h * SIZE); }
    void main() {
      float age = uClock - iA.x, life = iA.y, type = iA.z;
      if (age < 0.0 || age >= life || life <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      float t = age / life;
      float r = mix(iSize.x, iSize.y, 1.0 - pow(1.0 - t, 2.0));
      vec3 p = vec3(0.0); // метры от точки удара
      vec3 vel = vec3(0.0); // скорость искры
      vInner = 0.0;
      vSide = 0.0;
      float puffAlpha = 1.0;
      if (type > 9.5) { // тень облака на земле: тянется от Солнца, растёт вместе со столбом
        float s = max(0.0, age - ${CFG.riseFromSec.toFixed(1)}), cool = ${CFG.coolSec.toFixed(1)};
        float top = 16.0 * (1.0 - exp(-age / 0.35)) + iSize.x * 0.8 * cool * (1.0 - exp(-s / cool));
        vec2 away = -uSunDir.xz / max(length(uSunDir.xz), 0.05);
        float reach = min(top * length(uSunDir.xz) / max(uSunDir.y, 0.2), 140.0);
        float w = 15.0 + 0.55 * min(s, 14.0), along = mix(-w * 0.8, reach + w * 0.6, position.y * 0.5 + 0.5);
        p.xz = away * along + vec2(-away.y, away.x) * position.x * w + uWind.xz * min(s, 14.0) * 0.4 * (position.y * 0.5 + 0.5);
        p.y = 0.5 / SIZE + dot(iVel.xz, p.xz);
        vUv = position.xy;
        vInfo = vec4(t, type, iA.w, age);
        vSoft = vec2(1.0, 0.001);
        vPuff = 1.0;
        vRad = 1.0;
        vec4 sv = viewMatrix * vec4(iPos + p * U, 1.0);
        sv.xyz *= 1.0 - min(0.04, 5.0 / max(length(cameraPosition - iPos) / U * SIZE, 1.0));
        gl_Position = projectionMatrix * sv;
        #include <logdepthbuf_vertex>
        return;
      }
      if (type > 8.5) { // тлеющий дымок: клубы по очереди выходят из воронки, пока не истечёт срок тления
        float period = 16.0, cyc = age / period + iVel.x; // iVel: сдвиг фазы, разброс x, разброс z
        float u = fract(cyc), born = age - u * period; // когда вышел этот клуб
        if (born < 7.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        float a1 = u * period;
        float top = mix(0.5, 1.0, iA.w); // каждый клуб тает на своей высоте: верх рвётся, а не кончается шапочкой
        p = vec3(iVel.y, 0.0, iVel.z) * (0.3 + 0.25 * a1 + 0.035 * a1 * a1);
        p.y = 0.05 + 2.3 * a1 * (1.0 - 0.012 * a1); // струйка выходит прямо из воронки
        p.x += sin(a1 * 0.55 + iA.w * 6.283) * 0.12 * a1;
        p.z += sin(a1 * 0.43 + iA.w * 17.0) * 0.10 * a1;
        p += uWind * a1 * (0.08 + 0.014 * a1) * windAt(p.y); // чем выше, тем сильнее сносит
        r = mix(iSize.x, iSize.y * 0.85, pow(u, 0.75)) * mix(0.75, 1.0, smoothstep(0.0, 0.1, u)) * (0.75 + 0.5 * fract(iA.w * 7.0)); // у воронки компактнее
        puffAlpha = smoothstep(0.0, 0.006, u) * (1.0 + 0.9 * (1.0 - smoothstep(0.02, 0.14, u))) * (1.0 - smoothstep(0.15, 1.0, u / top))
          * smoothstep(8.0, 20.0, age) * (1.0 - smoothstep(0.45, 1.0, t));
        vSide = clamp(u / top, 0.0, 1.0); // доля пути: по ней рвётся край
      } else if (type > 7.5) { // искры: быстрый разлёт, торможение о воздух и тяготение
        float tau = 0.35, k = 1.0 - exp(-age / tau);
        p = iVel * tau * k;
        p.y -= 9.81 / SIZE * tau * (age - tau * k);
        vel = iVel * exp(-age / tau);
        vel.y -= 9.81 / SIZE * tau * k;
        if (p.y < 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      } else if (type < 1.5) { // комья (0) и струи грунта (1): сопротивление воздуха и тяготение
        float tau = type < 0.5 ? 2.0 : 0.55, g = type < 0.5 ? 9.81 / SIZE : 5.0; // комья падают с настоящим ускорением
        float k = 1.0 - exp(-age / tau);
        p = iVel * tau * k;
        p.y -= g * tau * (age - tau * k);
        if (type < 0.5 && p.y <= 0.0 && age > 0.12) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; } // ком упал
        p.y = max(p.y, r * 0.3);
        vel = iVel * exp(-age / tau);
        p += uWind * age * (type < 0.5 ? 0.0 : 0.6) * windAt(p.y);
      } else if (type < 2.5) { // клубы пыли по фронту кольца
        float e = 1.0 - pow(1.0 - min(1.0, age / ${CFG.ringSec.toFixed(2)}), 2.4);
        p = iVel * (0.1 + 0.9 * e + 0.02 * age);
        vSide = clamp(dot(p, uSunDir) / 24.0, -1.0, 1.0);
        p.y = r * 0.16 + dot(iDir.zw, p.xz); // лежит на земле и повторяет её уклон
      } else if (type < 3.5) { // дым: взрывной разлёт полусферой, затем всплытие, рост шапки и снос ветром
        float heat = iDir.z, k = 1.0 - exp(-age / ${CFG.dragSec.toFixed(2)});
        p = iVel * ${CFG.dragSec.toFixed(2)} * k; // фаза 1
        float s = max(0.0, age - ${CFG.riseFromSec.toFixed(1)}), cool = ${CFG.coolSec.toFixed(1)};
        // фаза 2: скорость подъёма нарастает за ~0,6 с и спадает по мере остывания
        float lift = iSize.y * heat * (cool * (1.0 - exp(-s / cool)) - 0.6 * (1.0 - exp(-s / 0.6)));
        float cap = heat * heat * (1.0 - exp(-s / 3.0));
        // шапка раздаётся вширь, а под ней воздух затягивает дым к оси: получается узкая ножка
        float neck = smoothstep(0.1, 0.28, heat) * (1.0 - smoothstep(0.5, 0.72, heat));
        p.xz *= (1.0 + 1.35 * cap + 0.012 * s) * mix(1.0, 0.42, neck * (1.0 - exp(-s / 2.2))) * mix(1.0, 0.62, (1.0 - smoothstep(0.05, 0.3, heat)) * (1.0 - exp(-s / 3.0))); // и подошва стягивается к воронке
        p.y = p.y * mix(exp(-s / 14.0), 1.0, smoothstep(0.1, 0.5, heat)) + lift;
        // клубление: горячие клубы медленно обходят вихревое кольцо, наружу и вниз по краю шапки
        float swirl = min(s, 8.0) * 0.45 * heat, ph = iA.w * 6.2832 + s * (0.25 + 0.3 * iA.w);
        vec2 radial = p.xz / max(length(p.xz), 0.5);
        p.xz += radial * swirl * cos(ph) + vec2(-radial.y, radial.x) * swirl * 0.6 * sin(ph * 0.7);
        p.y += swirl * 0.8 * sin(ph);
        r = iSize.x * (0.3 + 0.7 * k) * (1.0 - 0.2 * neck * (1.0 - exp(-s / 3.0))) * (1.0 + (0.35 + 0.75 * heat) * (1.0 - exp(-s / 7.0)) + 0.012 * s);
        r /= pow(1.0 + pow(r / ${CFG.puffMaxM.toFixed(1)}, 4.0), 0.25); // клубы не раздуваются в огромные блины
        float h0 = max(p.y, 0.0); // высота клуба над землёй
        p.y = h0 + r * 0.35;
        float high = clamp(p.y / 60.0, 0.0, 1.3); // сдвиг ветра: чем выше, тем сильнее
        float blown = min(s, 12.0) + 0.35 * max(0.0, s - 12.0);
        p += uWind * blown * (${CFG.windGround.toFixed(2)} + ${CFG.windTop.toFixed(2)} * high) * windAt(h0);
        // центр облака поднимается вместе со средним клубом; от него считаем, какой бок облака освещён
        float midY = 5.0 + iSize.y * 0.5 * (cool * (1.0 - exp(-s / cool)) - 0.6 * (1.0 - exp(-s / 0.6)));
        vSide = clamp(dot(p - vec3(0.0, midY, 0.0) - uWind * blown * 0.25, uSunDir) / (9.0 + 0.9 * min(s, 14.0)), -1.0, 1.0);
        puffAlpha = heat;
      } else if (type < 4.5) { // вспышка
        p.y = iSize.x * 0.55;
        r = iSize.x * (0.65 + 0.35 * min(1.0, age / 0.025));
      } else if (type > 6.5) { // ударная волна: быстро расходится и тормозит
        float u = clamp(age / life, 0.0, 1.0);
        r = mix(2.0, iSize.y, 1.0 - pow(1.0 - u, 2.6));
      } else if (type > 5.5) { // сплошной диск пылевого кольца, читается сверху
        r = mix(2.5, iSize.y, 1.0 - pow(1.0 - min(1.0, age / ${CFG.ringSec.toFixed(2)}), 2.4)) * (1.0 + 0.04 * age);
      }
      // размеры только в мировых метрах: от расстояния до камеры они не зависят, уменьшает их обычная перспектива
      bool lifted = type < 1.5 || (type > 2.5 && type < 3.5) || (type > 7.5 && type < 8.5);
      if (lifted) p.xz += iDir.xy * clamp(p.y, 0.0, 25.0); // выброс и столб наклонены по направлению падения
      if (type > 0.5 && type < 3.5) {
        float since = type > 1.5 && type < 2.5 ? age + 0.04 : uClock - iDir.w;
        float flash = 1.0 - smoothstep(0.02, ${CFG.innerSec.toFixed(2)}, since);
        vInner = (type > 1.5 && type < 2.5 ? 0.3 : 1.0) * flash * exp(-max(p.y, 0.0) / 16.0) * exp(-length(p.xz) / 30.0);
      }
      vUv = position.xy;
      vInfo = vec4(t, type, iA.w, age);
      vPuff = puffAlpha;
      vRad = r;
      vec3 wp = iPos + p * U;
      vec4 mv;
      float camD = length(cameraPosition - iPos) / U;
      if (type > 7.5 && type < 8.5) { // искра вытянута вдоль своей скорости
        mv = viewMatrix * vec4(wp, 1.0);
        vec2 dv = (mat3(viewMatrix) * vel).xy;
        float sp = length(dv);
        vec2 dir = sp > 0.001 ? dv / sp : vec2(0.0, 1.0);
        float len = max(r, length(vel) * 0.028);
        mv.xy += (dir * position.x * len + vec2(-dir.y, dir.x) * position.y * r) * U;
      } else if (type > 4.5 && type < 6.5) { // пятно света и кольцо пыли лежат на земле
        mv = viewMatrix * vec4(wp + vec3(position.x, 0.0, position.y) * r * U + vec3(0.0, (0.8 / SIZE + dot(iVel.xz, position.xy) * r) * U, 0.0), 1.0);
        mv.xyz *= 1.0 - min(0.04, 5.0 / max(camD * SIZE, 1.0)); // чуть ближе к камере по тому же лучу: бугры рельефа не режут пятно по граням
      } else {
        mv = viewMatrix * vec4(wp, 1.0);
        float a = (type > 0.5 && type < 2.5) || type > 8.5 ? iA.w * 6.2832 + age * (iA.w - 0.5) * 0.5 : 0.0; // клубы столба не крутим: у них свет и тень
        float c = cos(a), s = sin(a);
        vec2 off = mat2(c, s, -s, c) * position.xy * r;
        if (type > 1.5 && type < 2.5) off = position.xy * r * vec2(1.35, 0.62); // юбка низкая и широкая
        if (type < 1.5 && type > 0.5) { // струя грунта вытянута по полёту и заостряется
          vec2 jd = (mat3(viewMatrix) * iVel).xy;
          jd /= max(length(jd), 0.01);
          float st = 1.0 + 1.3 * exp(-age / 0.7);
          off = (jd * position.y * st + vec2(-jd.y, jd.x) * position.x / sqrt(st)) * r;
        }
        mv.xy += off * U;
      }
      // высота вершины над точкой удара: у самой земли спрайт тает, а не обрезается по прямой
      vec3 rel = (inverse(viewMatrix) * mv).xyz - iPos;
      vSoft = vec2(rel.y / U, type > 6.5 ? 0.12 * r : clamp(0.45 * r, 0.3, 7.0));
      if ((type > 4.5 && type < 6.5) || (type > 7.5 && type < 8.5)) vSoft = vec2(1.0, 0.001);
      if (type > 8.5) vSoft.y = 1.6; // тление выходит из пятна плавно, без ровного среза
      if (type > 6.5 && type < 7.5 && camD < r * 1.3) vInfo.x = max(vInfo.x, smoothstep(1.3, 0.8, camD / r)); // камера внутри волны
      gl_Position = projectionMatrix * mv;
      #include <logdepthbuf_vertex>
    }`;

  const FRAG = `
    uniform sampler2D uNoise, uBillow;
    uniform vec3 uSunDir;
    uniform float uFlashAtt;
    uniform vec3 uSunView;
    varying vec2 vUv;
    varying vec4 vInfo;
    varying vec2 vSoft;
    varying float vInner;
    varying float vPuff;
    varying float vRad; // радиус клуба, м: рельеф держит размер в метрах и не растягивается
    varying float vSide;
    uniform float uFade;
    #include <common>
    #include <logdepthbuf_pars_fragment>
    void main() {
      #include <logdepthbuf_fragment>
      float t = vInfo.x, type = vInfo.y, seed = vInfo.z, age = vInfo.w;
      float d = length(vUv);
      if (type > 9.5) { // тень: широкая под шапкой, уже под ножкой, края мягкие и рваные
        float u = vUv.y * 0.5 + 0.5, wob = texture2D(uNoise, vUv * vec2(0.22, 0.35) + seed).r - 0.5;
        float wide = mix(0.62, 0.95, smoothstep(0.35, 0.75, u));
        float sh = (1.0 - smoothstep(wide * 0.45, wide, abs(vUv.x) + wob * 0.4)) * smoothstep(0.0, 0.16, u) * (1.0 - smoothstep(0.72, 0.98, u + wob * 0.2));
        sh *= 0.62 * smoothstep(0.05, 0.5, age) * (1.0 - smoothstep(6.0, 34.0, age)) * smoothstep(0.05, 0.3, uSunDir.y) * uFade;
        if (sh < 0.004) discard;
        gl_FragColor = vec4(vec3(0.02, 0.025, 0.04) * sh, sh);
        return;
      }
      if (d > 1.0) discard;
      float day = smoothstep(-0.1, 0.25, uSunDir.y);
      float edgeFade = 1.0 - smoothstep(0.7, 0.98, d); // гарантированный ноль задолго до краёв квадрата
      float decal = 1.0 - smoothstep(0.2, 0.9, d); // пятна на земле: ноль на 0,45 размера квадрата, край не виден никогда
      float ground = smoothstep(0.0, vSoft.y, vSoft.x);
      if (type > 7.5 && type < 8.5) { // искра: яркое горячее ядро штриха
        float body = (1.0 - smoothstep(0.2, 1.0, abs(vUv.y))) * (1.0 - smoothstep(0.35, 1.0, abs(vUv.x)));
        vec3 hot = mix(vec3(1.0, 0.97, 0.85), vec3(1.0, 0.45, 0.08), smoothstep(0.0, 0.75, t));
        gl_FragColor = vec4(hot * body * 2.2 * (1.0 - smoothstep(0.55, 1.0, t)) * uFade, 0.0);
        return;
      }
      if (type > 3.5 && type < 5.5) { // свет: складывается с фоном (альфа 0)
        float fade = 1.0 - smoothstep(0.45, 1.0, t);
        vec3 c = type > 4.5
          ? vec3(1.0, 0.74, 0.40) * pow(1.0 - d, 1.8) * 0.9 * decal
          : (vec3(1.0, 0.99, 0.90) * pow(1.0 - d, 1.3) * 1.9 + vec3(1.0, 0.66, 0.20) * pow(1.0 - d, 2.4) * 0.8) * ground * decal;
        gl_FragColor = vec4(c * fade * uFlashAtt * uFade, 0.0);
        return;
      }
      if (type > 6.5 && type < 7.5) { // ударная волна: тонкий белёсый фронт, внутри прозрачно
        float rim = smoothstep(0.55, 0.9, d) * (1.0 - smoothstep(0.9, 0.99, d));
        float wa = (pow(rim, 1.6) + 0.06 * (1.0 - d)) * ${CFG.waveAlpha.toFixed(2)} * pow(1.0 - t, 1.5) * ground;
        wa *= uFade;
        if (wa < 0.004) discard;
        gl_FragColor = vec4(vec3(0.90, 0.92, 0.95) * mix(0.03, 1.0, day) * wa, wa);
        return;
      }
      // искажение краёв многооктавным шумом: два прохода, чтобы контур был рваным, а не круглым
      float turn = seed * 6.2832 + (seed - 0.5) * (2.2 * (1.0 - exp(-age / 4.0)) + 0.3 * age); // клубы поворачиваются, свет и тень остаются по Солнцу
      vec2 ru = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * vUv;
      float grow = type > 2.5 && type < 3.5 ? pow(max(vRad, 5.0) / 8.0, 0.7) : 1.0; // у крупного клуба рельефа больше, а не крупнее
      vec2 q = ru * 0.28 * grow + vec2(seed * 7.3, seed * 3.1) + vec2(0.0, -age * 0.025);
      vec2 warp = texture2D(uNoise, q).rg - 0.5;
      vec2 q2 = q * 2.1 + warp * 0.35 + 0.37;
      float n = texture2D(uNoise, q2).r;
      float n2 = texture2D(uNoise, q2 * 2.3 + 0.19).g;
      float dd = d + warp.x * 0.75 + (n - 0.5) * 0.7 + (n2 - 0.5) * 0.3;
      float a; vec3 col;
      if (type < 0.5) { // ком земли
        a = (1.0 - smoothstep(0.4, 0.85, dd)) * edgeFade * (1.0 - smoothstep(0.85, 1.0, t));
        col = vec3(0.17, 0.13, 0.095);
        ground = 1.0;
      } else if (type > 5.5 && type < 6.5) { // диск кольца: плотный край, прозрачная середина
        float rr = d + warp.x * 0.7 + (n - 0.5) * 0.5;
        float rim = exp(-pow((rr - 0.5) / 0.2, 2.0));
        a = (rim * 0.28 + 0.3 * (1.0 - smoothstep(0.15, 0.85, rr))) * (1.0 - smoothstep(0.4, 0.9, d)) * (1.0 - smoothstep(0.12, 1.0, t)) * (0.35 + 1.2 * n2);
        col = mix(vec3(0.50, 0.44, 0.35), vec3(0.74, 0.67, 0.55), n);
      } else if (type < 2.5) {
        a = smoothstep(0.95, 0.2, dd) * edgeFade;
        float lit = clamp(0.55 + 0.4 * vUv.y + (n - 0.5) * 1.1, 0.0, 1.0);
        if (type < 1.5) { col = mix(vec3(0.12, 0.092, 0.068), vec3(0.42, 0.335, 0.245), lit); a *= 0.9 * (1.0 - smoothstep(0.25, 1.0, t)); }
        else { // юбка: песочная пыль, со стороны Солнца светлее
          lit = clamp(0.45 + 0.45 * vSide + 0.3 * vUv.y + (n - 0.5) * 0.9, 0.0, 1.0);
          col = mix(vec3(0.31, 0.275, 0.235), vec3(0.78, 0.70, 0.57), lit);
          a = (1.0 - smoothstep(0.1, 0.95, d + warp.x * 0.5 + (0.5 - texture2D(uBillow, vUv * vec2(0.5, 0.25) + seed * 7.0).r) * 1.1)) * edgeFade * 0.4 * (1.0 - smoothstep(0.1, 1.0, t));
        }
      } else if (type > 8.5) { // тление: тонкий серо-чёрный дымок
        vec4 sb = texture2D(uBillow, ru * 0.34 + vec2(seed * 5.1, seed * 9.7) + warp * 0.2);
        float dens = 1.0 - d + (sb.r - 0.55) * 0.9 + (n - 0.5) * 0.5 + (n2 - 0.5) * 0.35;
        float thr = 0.34 + 0.35 * vSide, soft = mix(0.12, 0.3, vSide);
        a = smoothstep(thr - soft, thr + soft, dens) * edgeFade * 0.55 * vPuff;
        float lit = clamp(0.35 + 0.35 * vUv.y + (sb.r - 0.5) * 0.9 + (n - 0.5) * 0.5, 0.0, 1.0);
        col = mix(vec3(0.11, 0.11, 0.12), vec3(0.44, 0.43, 0.42), lit);
      } else { // клуб дыма: объёмная светотень по Солнцу, в тени холодный отсвет неба
        float outer = clamp((type - 3.0) * 5.0, 0.0, 1.0); // 0 — графитовое ядро, 1 — светлые пыльные клубы снаружи
        float haze = smoothstep(0.62, 0.7, outer); // дольки облака чёткие, а часть наружных клубов — рваная полупрозрачная дымка
        // клубы «цветной капустой»: рельеф из слипшихся полусфер, по нему и край, и нормаль, и тёмные щели
        float tr = seed * 6.2832 + (seed - 0.5) * 1.1 * (1.0 - exp(-age / 5.0));
        mat2 rot = mat2(cos(tr), sin(tr), -sin(tr), cos(tr));
        vec2 bq = rot * vUv * mix(0.24, 0.36, fract(seed * 13.0)) * grow + vec2(seed * 5.1, seed * 9.7) + warp * 0.13 + vec2(0.0, 0.004) * age;
        vec4 b1 = texture2D(uBillow, bq), b2 = texture2D(uBillow, bq * 2.4 + 0.31 + warp * 0.15);
        vec4 b3 = texture2D(uBillow, bq * 5.3 + 0.67 + warp * 0.2); // мелкие «барашки»
        float h = b1.r * 0.52 + b2.r * 0.3 + b3.r * 0.18;
        vec2 bump = ((b1.ba - 0.5) * 1.25 + (b2.ba - 0.5) * 0.85 + (b3.ba - 0.5) * 0.5) * rot; // обратный поворот нормали
        // самозатенение: рельеф в сторону Солнца выше — здесь складка в тени, ниже — освещённый гребень
        vec2 toSun = rot * uSunView.xy;
        float hs = texture2D(uBillow, bq + toSun * 0.035).r * 0.6 + texture2D(uBillow, bq * 2.4 + 0.31 + warp * 0.15 + toSun * 0.045).r * 0.4;
        float fold = smoothstep(-0.16, 0.2, hs - (b1.r * 0.6 + b2.r * 0.4));
        // край: порог по плотности, узкий почти всю жизнь; облако тает, потому что порог растёт и съедает его кусками
        float wear = smoothstep(0.55, 1.0, t);
        float dens = 1.0 - d + (h - 0.55) * 1.0 - warp.x * mix(0.3, 1.1, haze) + (n - 0.5) * 0.22 + (n2 - 0.5) * 0.2 + (b3.r - 0.5) * 0.16;
        float thr = mix(0.33, 0.45, haze) + 0.4 * smoothstep(0.3, 1.0, t);
        float soft = mix(mix(0.09, 0.13, smoothstep(5.0, 25.0, age)) + 0.09 * haze, 0.3, wear);
        a = smoothstep(thr - soft, thr + soft, dens) * edgeFade;
        float edge = 1.0 - (dens - thr); // у самого края клуба темнее
        vec3 nv = normalize(vec3(vUv * 1.25 + bump * 1.15, sqrt(max(0.05, 1.0 - d * d)) + 0.05));
        // свет одинаково мягкий при облёте: half-lambert на клубе и на всём облаке, поэтому теневой бок не проваливается в чёрное
        float ndl = dot(nv, uSunView) * 0.5 + 0.5;
        float side = vSide * 0.5 + 0.5;
        float sun = pow(ndl, 1.5) * mix(0.42, 1.0, smoothstep(0.0, 1.0, side));
        float sky = 0.62 + 0.38 * dot(nv, viewMatrix[1].xyz); // небо светит сверху, с любой стороны одинаково
        // рельеф от Солнца не зависит: впадины шума темнее, выпуклости светлее
        float fbm = h * 0.6 + n * 0.25 + n2 * 0.15;
        float relief = mix(0.42, 1.22, smoothstep(0.24, 0.72, fbm)) * (0.86 + 0.28 * fract(seed * 7.0)) * mix(1.0, 0.72, smoothstep(0.6, 0.95, edge) * (1.0 - wear)) * mix(1.22, 0.62, fold);
        float back = max(-uSunView.z, 0.0); // против Солнца свет просачивается сквозь тонкие края
        float lit = clamp(sun, 0.0, 1.0);
        col = vec3(0.225, 0.24, 0.27) * sky + vec3(0.50, 0.46, 0.405) * sun + vec3(0.17, 0.155, 0.135) * back * (0.35 + 0.65 * smoothstep(0.3, 1.0, d));
        col *= mix(0.88, 1.06, outer) * relief;
        col = mix(col, col * vec3(1.03, 0.985, 0.90), (1.0 - 0.7 * vPuff) * (1.0 - smoothstep(4.0, 16.0, age))); // у земли бурый от грунта
        col = mix(col, vec3(0.46, 0.46, 0.48) * (0.7 + 0.6 * lit) * relief, 0.22 * smoothstep(8.0, ${CFG.lifeSec.toFixed(1)}, age)); // к концу светлеет и тает
        // Плотность в два слоя: ядро первые denseSec почти непрозрачно и закрывает всё за собой, оболочка пропускает свет.
        // Потом облако плавно редеет до нуля к концу жизни, холодная ножка у земли — раньше шапки
        float thin = smoothstep(${CFG.denseSec.toFixed(1)}, 26.0, age);
        a *= mix(${CFG.coreAlpha.toFixed(2)}, ${CFG.shellAlpha.toFixed(2)}, smoothstep(0.0, 0.5, outer)) * mix(1.0, 0.5, haze) * smoothstep(0.0, 0.08, age);
        a *= mix(1.0, mix(0.5, 0.8, vPuff), thin) * (1.0 - smoothstep(0.45, 1.0, t));
      }
      a *= ground;
      a *= smoothstep(0.0, 0.03, age) * uFade;
      if (a < 0.003) discard;
      col *= mix(0.03, 1.0, day); // ночью после вспышки — почти чёрные силуэты
      col += vec3(1.0, 0.55, 0.16) * vInner * (0.55 + 0.9 * n2); // свет ядра изнутри, гаснет за 0,15 с
      gl_FragColor = vec4(col * a, a);
    }`;

  // Звук удара РСЗО по коду пользователя: щелчок, ядро удара, саб, раскат по земле, треск осколков и ранние отражения
  function bakeGradImpactBuffers(audioCtx, variations) {
    const sampleRate = audioCtx.sampleRate;
    const length = Math.floor(sampleRate * CFG.bakeSec);
    const buffers = [];
    for (let v = 0; v < variations; v++) {
      const buffer = audioCtx.createBuffer(1, length, sampleRate);
      const data = buffer.getChannelData(0);
      let lpBlast = 0, lpRumble = 0, lpSub = 0, hpCrack = 0, prevNoise = 0, phase = 0;
      const subFreqStart = 110 + Math.random() * 35;
      const subFreqEnd = 24 + Math.random() * 8;
      const echoDelay1 = Math.floor((0.11 + Math.random() * 0.06) * sampleRate);
      const echoDelay2 = Math.floor((0.27 + Math.random() * 0.09) * sampleRate);
      for (let i = 0; i < length; i++) {
        const t = i / sampleRate;
        const white = Math.random() * 2 - 1;
        // 1. щелчок детонации (0–35 мс)
        hpCrack = white - prevNoise * 0.65;
        prevNoise = white;
        const crack = hpCrack * Math.exp(-t * 95.0) * 1.6;
        // 2. ядро фугасного удара (0–300 мс)
        lpBlast += 0.14 * (white - lpBlast);
        const blast = lpBlast * Math.exp(-t * 11.5) * 2.4;
        // 3. тяжёлый саб-удар
        const subFreq = subFreqEnd + (subFreqStart - subFreqEnd) * Math.exp(-t * 28.0);
        phase += (2 * Math.PI * subFreq) / sampleRate;
        lpSub += 0.05 * (white - lpSub);
        const sub = (Math.sin(phase) * 0.7 + lpSub * 1.4) * Math.exp(-t * 9.0) * 1.5;
        // 4. глухой раскат по земле
        lpRumble += 0.025 * (white - lpRumble);
        const rumble = lpRumble * Math.min(1.0, t / 0.04) * Math.exp(-t * 1.85) * 2.8;
        // 5. треск разлёта земли и осколков
        let debris = 0;
        if (t > 0.04 && t < 0.85 && Math.random() < 0.008) debris = (Math.random() * 2 - 1) * Math.exp(-(t - 0.04) * 3.5) * 0.45;
        let sample = Math.tanh((crack + blast + sub + rumble + debris) * 1.35);
        if (i > echoDelay1) sample += data[i - echoDelay1] * 0.24;
        if (i > echoDelay2) sample += data[i - echoDelay2] * 0.14;
        if (i > length - 2000) sample *= (length - i) / 2000;
        data[i] = Math.max(-1, Math.min(1, sample * 0.85));
      }
      buffers.push(buffer);
    }
    return buffers;
  }

  // Бесшовный многооктавный шум на весь диапазон 0..1 (два независимых канала): считается один раз
  function makeFbmTexture() {
    const T = window.THREE, N = 128, data = new Uint8Array(N * N * 4);
    for (let ch = 0; ch < 2; ch++) {
      const sum = new Float32Array(N * N);
      let amp = 1;
      for (let cells = 4; cells <= 32; cells *= 2, amp *= 0.6) {
        const grid = Float32Array.from({ length: cells * cells }, () => Math.random());
        const at = (x, y) => grid[(y % cells) * cells + (x % cells)];
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
          const fx = x / N * cells, fy = y / N * cells, ix = Math.floor(fx), iy = Math.floor(fy);
          const u = (fx - ix) * (fx - ix) * (3 - 2 * (fx - ix)), v = (fy - iy) * (fy - iy) * (3 - 2 * (fy - iy));
          const a = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * u;
          const b = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * u;
          sum[y * N + x] += (a + (b - a) * v) * amp;
        }
      }
      let lo = Infinity, hi = -Infinity;
      for (const s of sum) { lo = Math.min(lo, s); hi = Math.max(hi, s); }
      for (let i = 0; i < N * N; i++) data[i * 4 + ch] = Math.round((sum[i] - lo) / (hi - lo) * 255);
    }
    const tex = new T.DataTexture(data, N, N, T.RGBAFormat);
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.magFilter = T.LinearFilter;
    tex.minFilter = T.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  }

  // Рельеф клубов: объединение полусфер трёх размеров. R — высота, B и A — уклон по x и y; без швов, считается один раз
  function makeBillowTexture() {
    const T = window.THREE, N = 256, H = new Float32Array(N * N), data = new Uint8Array(N * N * 4);
    let amp = 1, total = 0;
    for (let cells = 5; cells <= 20; cells *= 2, amp *= 0.45) {
      total += amp;
      const px = Float32Array.from({ length: cells * cells }, () => Math.random()), py = Float32Array.from({ length: cells * cells }, () => Math.random());
      const rr = Float32Array.from({ length: cells * cells }, () => 0.72 + 0.4 * Math.random());
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const fx = x / N * cells, fy = y / N * cells, ix = Math.floor(fx), iy = Math.floor(fy);
        let best = 0;
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
          const k = ((iy + j + cells) % cells) * cells + ((ix + i + cells) % cells);
          const dx = ix + i + px[k] - fx, dy = iy + j + py[k] - fy, q = rr[k] * rr[k] - dx * dx - dy * dy;
          if (q > best) best = q;
        }
        H[y * N + x] += Math.sqrt(best) * amp;
      }
    }
    // сглаживание: щели между клубами мягкие, как у дыма, а не трещины камня
    const B = new Float32Array(N * N);
    for (let pass = 0; pass < 3; pass++) {
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let a = 0; for (let k = -3; k <= 3; k++) a += H[y * N + (x + k + N) % N]; B[y * N + x] = a / 7; }
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let a = 0; for (let k = -3; k <= 3; k++) a += B[((y + k + N) % N) * N + x]; H[y * N + x] = a / 7; }
    }
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const o = (y * N + x) * 4, gx = (H[y * N + (x + 1) % N] - H[y * N + (x + N - 1) % N]) / total, gy = (H[((y + 1) % N) * N + x] - H[((y + N - 1) % N) * N + x]) / total;
      data[o] = Math.round(Math.min(1, H[y * N + x] / total) * 255);
      data[o + 2] = Math.round(Math.max(0, Math.min(1, 0.5 - gx * 9)) * 255);
      data[o + 3] = Math.round(Math.max(0, Math.min(1, 0.5 - gy * 9)) * 255);
    }
    const tex = new T.DataTexture(data, N, N, T.RGBAFormat);
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.magFilter = T.LinearFilter;
    tex.minFilter = T.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  }

  // Следы гари и разбросанного грунта на земле: один вызов на весь кольцевой буфер
  const SCAR_VERT = `
    attribute vec3 sPos;
    attribute vec4 sA; // радиус (м), случайное, время удара, занят
    attribute vec2 sSlope;
    uniform float uClock;
    varying vec2 vUv;
    varying vec2 vInfo; // случайное, проявление
    #include <common>
    #include <logdepthbuf_pars_vertex>
    const float U = ${M.toFixed(8)};
    void main() {
      if (sA.w < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      vUv = position.xy;
      vInfo = vec2(sA.y, smoothstep(0.02, 0.2, uClock - sA.z));
      vec2 xz = position.xy * sA.x * U;
      vec3 wp = sPos + vec3(xz.x, dot(sSlope, xz), xz.y);
      gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      #include <logdepthbuf_vertex>
    }`;
  const SCAR_FRAG = `
    uniform sampler2D uNoise;
    uniform vec3 uSunDir;
    varying vec2 vUv;
    varying vec2 vInfo;
    #include <common>
    #include <logdepthbuf_pars_fragment>
    void main() {
      #include <logdepthbuf_fragment>
      float d = length(vUv), seed = vInfo.x;
      vec2 q = vUv * 0.45 + vec2(seed * 5.7, seed * 2.9);
      vec2 warp = texture2D(uNoise, q).rg - 0.5;
      float n = texture2D(uNoise, q * 2.6 + warp * 0.4).r;
      float rays = texture2D(uNoise, vec2(atan(vUv.y, vUv.x) * 0.8 + seed, d * 0.35)).g; // разбросанный грунт лучами
      float dd = d + warp.x * 0.55 + (n - 0.5) * 0.45 - (rays - 0.5) * 0.35;
      float a = smoothstep(0.92, 0.3, dd) * (1.0 - smoothstep(0.55, 0.9, d)) * 0.88 * vInfo.y;
      if (a < 0.01) discard;
      vec3 col = mix(vec3(0.045, 0.040, 0.037), vec3(0.27, 0.20, 0.135), smoothstep(0.18, 0.72, dd + (n - 0.5) * 0.3));
      col *= mix(0.12, 1.0, smoothstep(-0.1, 0.25, uSunDir.y));
      gl_FragColor = vec4(col, a);
    }`;

  class GroundImpact {
    constructor(scene, _noise, sunDirUniform) {
      const T = window.THREE;
      const quad = new T.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0], 3);
      this.u = { uClock: { value: 0 }, uWind: { value: new T.Vector3() }, uNoise: { value: makeFbmTexture() }, uBillow: { value: makeBillowTexture() }, uSunDir: sunDirUniform, uFlashAtt: { value: 1 }, uSunView: { value: new T.Vector3(0, 1, 0) } };
      // у каждого удара свой меш: three.js сам рисует дальние раньше ближних, и дальнее кольцо не ложится поверх ближнего столба
      this.slots = [];
      // Модели установок лежат в группах с renderOrder 18, а three.js r128 сначала сравнивает порядок групп: дым без группы
      // рисовался раньше моделей, и они ложились поверх него. Своя группа ставит дым после них, глубина проверяется как обычно
      this.group = new T.Group();
      this.group.renderOrder = 30;
      scene.add(this.group);
      for (let k = 0; k < CFG.pool; k++) {
        const g = new T.InstancedBufferGeometry();
        g.setAttribute('position', quad);
        const attr = {};
        for (const [name, size] of [['iPos', 3], ['iVel', 3], ['iA', 4], ['iSize', 2], ['iDir', 4]]) {
          const a = new T.InstancedBufferAttribute(new Float32Array(PER * size), size);
          a.setUsage(T.DynamicDrawUsage);
          g.setAttribute(name, a);
          attr[name] = a;
        }
        g.instanceCount = PER;
        const fade = { value: 1 };
        const mesh = new T.Mesh(g, new T.ShaderMaterial({
          uniforms: Object.assign({ uFade: fade }, this.u), vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, depthTest: true, side: T.DoubleSide,
          blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor
        }));
        mesh.frustumCulled = false;
        mesh.renderOrder = 23.5; // после неба, горизонта, воды, карты и облаков
        mesh.visible = false;
        this.group.add(mesh);
        this.slots.push({ mesh, attr, fade, at: mesh.position, born: -1e9, end: 0, out: -1, sound: -1, puff: new Float32Array(SORT * SW), vx: 0, vy: 0, vz: 0 });
      }
      const sg = new T.InstancedBufferGeometry();
      sg.setAttribute('position', quad);
      this.scar = {};
      for (const [name, size] of [['sPos', 3], ['sA', 4], ['sSlope', 2]]) {
        const a = new T.InstancedBufferAttribute(new Float32Array(CFG.scars * size), size);
        a.setUsage(T.DynamicDrawUsage);
        sg.setAttribute(name, a);
        this.scar[name] = a;
      }
      sg.instanceCount = CFG.scars;
      this.scarMesh = new T.Mesh(sg, new T.ShaderMaterial({
        uniforms: { uClock: this.u.uClock, uNoise: this.u.uNoise, uSunDir: this.u.uSunDir }, vertexShader: SCAR_VERT, fragmentShader: SCAR_FRAG,
        transparent: true, depthWrite: false, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
      }));
      this.scarMesh.frustumCulled = false;
      this.scarMesh.renderOrder = 6;
      this.scarMesh.visible = false;
      scene.add(this.scarMesh);
      this.scarNext = 0;
      this.dir = new Float32Array(4); // общий наклон и время удара для частиц текущего spawn
      this.quake = { t: 0, dur: 0, amp: 0 };
      this.attr = null; // буферы слота, который сейчас заполняется
      this.next = 0;
      this.last = 0;
      this.alive = 0;
      this.clock = 0;
      // черновики для spawn, чтобы удар не создавал новых объектов
      this.jet = Array.from({ length: 13 }, () => [0, 0, 0, 0]);
      this.voices = new Float64Array(CFG.maxVoices);
      this.vAmp = new Float32Array(CFG.maxVoices);
      this.vGain = new Array(CFG.maxVoices).fill(null);
      this.vSrc = new Array(CFG.maxVoices).fill(null);
      this.order = new Int16Array(SORT);
      this.key = new Float32Array(SORT);
      this.view = new T.Vector3();
      this.turn = 0; // какой слот проверяем на поворот камеры
      this.buffers = null;
    }

    // свободное место; если все заняты (залп быстрее, чем тают старые) — самое бледное
    _slot() {
      let free = -1, weakest = 0, w = Infinity, fading = 0, oldest = -1;
      for (let i = 0; i < CFG.pool; i++) {
        const s = this.slots[(this.next + i) % CFG.pool], k = (this.next + i) % CFG.pool;
        if (!s.mesh.visible) { if (free < 0) free = k; continue; }
        if (s.out >= 0) fading++;
        else if (oldest < 0 || s.born < this.slots[oldest].born) oldest = k;
        const left = (s.out >= 0 ? s.fade.value : 1) * Math.max(0, s.end - this.clock);
        if (left < w) { w = left; weakest = k; }
      }
      // мест под живые столбы мало — самый старый начинает плавно таять заранее
      if (oldest >= 0 && this.alive - fading >= CFG.maxAlive) this.slots[oldest].out = 0;
      if (free < 0) { free = weakest; this.alive--; }
      this.next = (free + 1) % CFG.pool;
      return free;
    }

    _put(i, x, y, z, vx, vy, vz, born, life, type, r0, r1) {
      const A = this.attr;
      A.iPos.setXYZ(i, x, y, z);
      A.iVel.setXYZ(i, vx, vy, vz);
      A.iA.setXYZW(i, born, life, type, Math.random());
      A.iSize.setXY(i, r0, r1);
      A.iDir.setXYZW(i, this.dir[0], this.dir[1], this.dir[2], this.dir[3]);
    }

    // клуб в черновик слота: 0–2 скорость (или место в юбке), 3 рождение, 4 жизнь, 5 тип, 6 случайное, 7–8 размеры, 9–11 iDir.zw и высота для порядка
    _puff(P, i, vx, vy, vz, born, life, type, r0, r1, z, w, high) {
      const o = i * SW;
      P[o] = vx; P[o + 1] = vy; P[o + 2] = vz; P[o + 3] = born; P[o + 4] = life; P[o + 5] = type; P[o + 6] = Math.random();
      P[o + 7] = r0; P[o + 8] = r1; P[o + 9] = z; P[o + 10] = w; P[o + 11] = high;
    }

    // Клубы рисуются от дальних к ближним, иначе тёмный бок облака просвечивал бы поверх светлого.
    // Порядок считается при ударе и заново, когда камера обошла облако; память не выделяется
    _sort(s) {
      const K = this.key, O = this.order, P = s.puff, A = s.attr;
      for (let i = 0; i < SORT; i++) {
        const o = i * SW, m = P[o + 5] < 2.5 ? 1 : 0.9; // путь клуба дыма: разлёт (0,4 с) и рост шапки
        K[i] = (P[o] * s.vx + P[o + 2] * s.vz) * (P[o + 5] < 2.5 ? m : 0.4 * m) + P[o + 11] * s.vy;
        let j = i - 1;
        while (j >= 0 && K[O[j]] < K[i]) { O[j + 1] = O[j]; j--; }
        O[j + 1] = i;
      }
      for (let i = 0; i < SORT; i++) {
        const o = O[i] * SW, smoke = P[o + 5] > 2.5;
        A.iPos.setXYZ(i + 2, s.at.x, s.at.y, s.at.z);
        A.iVel.setXYZ(i + 2, P[o], P[o + 1], P[o + 2]);
        A.iA.setXYZW(i + 2, P[o + 3], P[o + 4], P[o + 5], P[o + 6]);
        A.iSize.setXY(i + 2, P[o + 7], P[o + 8]);
        A.iDir.setXYZW(i + 2, smoke ? s.lx : 0, smoke ? s.lz : 0, P[o + 9], P[o + 10]);
      }
      for (const name in A) A[name].needsUpdate = true;
    }

    // x,y,z — точка удара; distM — расстояние до камеры, м (null — без звука и тряски); dirX,dirZ — куда летела ракета;
    // slopeX,slopeZ — уклон земли под следом
    spawn(x, y, z, distM, dirX = 0, dirZ = 0, slopeX = 0, slopeZ = 0, camera = null) {
      const R = Math.random;
      const k = this._slot();
      const s = this.slots[k];
      this.attr = s.attr;
      this.last = k;
      this.alive++;
      s.at.set(x, y, z);
      s.born = this.clock;
      s.out = -1;
      s.fade.value = 1;
      s.sound = distM === null || distM > CFG.hearM ? -1 : distM / CFG.soundMs;
      s.age = 0; s.prev = -1; s.now = false; // фронт звука этого удара
      // каждый прилёт свой: высота и ширина столба, скорость подъёма, наклон
      const tall = 0.88 + 0.24 * R(), wide = 0.85 + 0.3 * R();
      const lean = Math.tan((CFG.tiltDeg[0] + (CFG.tiltDeg[1] - CFG.tiltDeg[0]) * R()) * Math.PI / 180);
      const len = Math.hypot(dirX, dirZ), dirAz = len > 1e-9 ? Math.atan2(dirZ, dirX) : R() * 6.283;
      this.dir[0] = Math.cos(dirAz) * lean;
      this.dir[1] = Math.sin(dirAz) * lean;
      this.dir[2] = 0; // у клубов дыма — нагрев 0…1
      this.dir[3] = this.clock;
      s.lx = this.dir[0];
      s.lz = this.dir[1];
      this.view.set(0, 0, -1);
      if (camera) this.view.copy(s.at).sub(camera.position).normalize();
      s.vx = this.view.x; s.vy = this.view.y; s.vz = this.view.z;
      const P = s.puff;
      let q = 0; // клубы лежат в начале буфера, поверх них комья, струи и вспышка
      let i = SORT + 2, end = CFG.lifeSec;
      const born = this.clock;
      const nJets = this.jet.length;
      const az0 = R() * 6.283;
      const jet = this.jet;
      for (let j = 0; j < nJets; j++) {
        const az = az0 + (j / nJets) * 6.283 + (R() - 0.5) * 0.9;
        const tilt = 0.25 + 1.0 * R(); // от вертикали: струи летят во все стороны
        const J = jet[j];
        J[0] = Math.cos(az) * Math.sin(tilt); J[1] = Math.cos(tilt); J[2] = Math.sin(az) * Math.sin(tilt); J[3] = 40 + 34 * R() * R();
      }
      for (let j = 0; j < CFG.clods; j++, i++) {
        const J = jet[j % nJets];
        const v = J[3] * (0.45 + 0.65 * R());
        const big = R() < 0.14;
        this._put(i, x, y, z, (J[0] + (R() - 0.5) * 0.55) * v, J[1] * v, (J[2] + (R() - 0.5) * 0.55) * v,
          born + 0.03 + R() * 0.05, 2 + 3 * R(), 0, big ? 0.75 : 0.22 + 0.25 * R(), big ? 0.75 : 0.22 + 0.25 * R());
      }
      for (let j = 0; j < CFG.jets; j++, i++) {
        const J = jet[j % nJets];
        const f = R(); // 0 — у основания струи, 1 — её острие
        const v = J[3] * (0.15 + 1.25 * f);
        this._put(i, x, y, z, (J[0] + (R() - 0.5) * 0.12) * v, J[1] * v, (J[2] + (R() - 0.5) * 0.12) * v,
          born + 0.03 + 0.04 * R(), 1.5 + 1.7 * R(), 1, 2.6 - 1.7 * f, 6.5 - 4.4 * f);
      }
      const ringR = (CFG.ringDiameterM[0] + (CFG.ringDiameterM[1] - CFG.ringDiameterM[0]) * R()) / 2;
      for (let j = 0; j < CFG.ring; j++) { // юбка: от воронки до края, к краю гуще
        const az = j * 2.39996 + R() * 0.5;
        const f = Math.sqrt((j + 0.5) / CFG.ring), d = ringR * (0.15 + 0.62 * f) * (0.9 + 0.2 * R());
        this._puff(P, q++, Math.cos(az) * d, 0, Math.sin(az) * d, born + 0.02 + 0.05 * R(), CFG.skirtSec[0] + (CFG.skirtSec[1] - CFG.skirtSec[0]) * R(), 2,
          3.5, 9 + 6 * R(), slopeX, slopeZ, 0);
      }
      // клубы от приземных к верхним (так и рисуются), азимут по золотому углу — поровну во все стороны
      const columnLife = CFG.columnLifeSec[0] + (CFG.columnLifeSec[1] - CFG.columnLifeSec[0]) * R();
      const rise = (CFG.riseMs[0] + (CFG.riseMs[1] - CFG.riseMs[0]) * R());
      const nw = CFG.wisps / CFG.puffs;
      for (let j = 0; j < CFG.puffs; j++) {
        const f = j / (CFG.puffs - 1);
        const el = (CFG.elevDeg[0] + (CFG.elevDeg[1] - CFG.elevDeg[0]) * Math.min(1, Math.max(0, f + (R() - 0.5) * 0.12))) * Math.PI / 180;
        const az = az0 + j * 2.39996 + (R() - 0.5) * 0.5;
        const v = CFG.burstMs[0] + (CFG.burstMs[1] - CFG.burstMs[0]) * (0.35 * R() + 0.65 * f);
        const vx = Math.cos(az) * Math.cos(el) * v * wide, vy = Math.sin(el) * v * tall, vz = Math.sin(az) * Math.cos(el) * v * wide;
        const heat = Math.min(1, Math.max(0.04, 1.35 * f - 0.25 + 0.2 * (R() - 0.5)));
        const life = columnLife * (0.45 + 0.55 * heat) * (0.85 + 0.15 * R());
        const r0 = (6.4 + 2.8 * R()) * (0.9 + 0.2 * f);
        const at = born + 0.03 + 0.04 * R();
        end = Math.max(end, at - born + life);
        this._puff(P, q++, vx * 0.9, vy, vz * 0.9, at, life, 3, r0, rise, heat, born, vy * 0.4 + heat * 10);
        // первый из спутников стоит на оси: столб без дыры в середине
        this._puff(P, q++, vx * (j % 2 ? 0.6 : 0.2), 4 + 22 * f, vz * (j % 2 ? 0.6 : 0.2), at, life, 3, r0 * (j % 2 ? 0.55 : 0.8 + 0.3 * R()), rise, Math.max(0.05, 0.85 * f), born, 2 + 9 * f);
        for (let k = 1; k < nw; k++) {
          const h = Math.max(0.03, heat * (0.75 + 0.35 * R())), wy = Math.max(3, vy * (0.65 + 0.6 * R()) + (R() - 0.5) * 10);
          this._puff(P, q++, vx * (0.45 + 0.7 * R()) + (R() - 0.5) * 11, wy, vz * (0.45 + 0.7 * R()) + (R() - 0.5) * 11,
            at + 0.02, life * (0.6 + 0.35 * R()), 3 + 0.2 * (k === nw - 1 ? 0.75 + 0.25 * R() : 0.25 + 0.35 * R()), r0 * (k === nw - 1 ? 0.8 + 0.5 * R() : 0.34 + 0.4 * R()), rise, h, born, wy * 0.4 + h * 10);
        }
      }
      // корень столба: средний снос приземных клубов вычитается, поэтому их центр ровно в центре воронки
      let mx = 0, mz = 0, mw = 0;
      for (let j = CFG.ring; j < SORT; j++) {
        const o = j * SW, w = Math.max(0, 1 - P[o + 9] / 0.4) * P[o + 7] * P[o + 7];
        mx += P[o] * w; mz += P[o + 2] * w; mw += w;
      }
      if (mw > 0) for (let j = CFG.ring; j < SORT; j++) {
        const o = j * SW, w = Math.min(1, Math.max(0, 2 - P[o + 9] / 0.4)); // приземные сдвигаются целиком, шапка остаётся
        P[o] -= mx / mw * w; P[o + 2] -= mz / mw * w;
      }
      this._sort(s);
      this._put(0, x, y, z, slopeX, 0, slopeZ, born, 36, 10, rise, 0);
      this._put(1, x, y, z, slopeX, 0, slopeZ, born + 0.04, 3.2, 6, ringR, ringR * 1.35);
      this._put(i++, x, y, z, 0, 0, 0, born, CFG.flashSec, 4, CFG.flashRadiusM, CFG.flashRadiusM);
      this._put(i++, x, y, z, slopeX, 0, slopeZ, born, CFG.glowSec, 5, CFG.glowRadiusM, CFG.glowRadiusM);
      const waveR = CFG.waveRadiusM[0] + (CFG.waveRadiusM[1] - CFG.waveRadiusM[0]) * R();
      this._put(i++, x, y, z, 0, 0, 0, born, CFG.waveSec, 7, 2, waveR);
      const nSparks = CFG.sparkMin + Math.floor(R() * (CFG.sparks - CFG.sparkMin + 1));
      for (let j = 0; j < CFG.sparks; j++, i++) {
        const az = R() * 6.283, el = 0.12 + 1.15 * R(), v = 30 + 40 * R();
        this._put(i, x, y, z, Math.cos(az) * Math.cos(el) * v, Math.sin(el) * v, Math.sin(az) * Math.cos(el) * v,
          born + 0.03 * R(), j < nSparks ? 0.3 + 0.2 * R() : 0, 8, 0.16, 0.1);
      }
      // часть воронок ещё долго тлеет
      const smoke = R() < CFG.smolderChance ? CFG.smolderSec[0] + (CFG.smolderSec[1] - CFG.smolderSec[0]) * R() : 0;
      for (let j = 0; j < CFG.smolder; j++, i++) {
        this._put(i, x, y, z, (j + 0.6 * R()) / CFG.smolder, R() - 0.5, R() - 0.5, born, smoke, 9, 1.1 + 0.6 * R(), 6 + 3 * R());
      }
      end = Math.max(end, smoke);
      s.end = born + Math.max(end, s.sound) + 0.5;
      for (const name in this.attr) this.attr[name].needsUpdate = true;
      // след гари остаётся до «Очистить небо»
      const sk = this.scarNext;
      this.scarNext = (sk + 1) % CFG.scars;
      this.scar.sPos.setXYZ(sk, x, y, z);
      this.scar.sA.setXYZW(sk, (CFG.scarDiameterM[0] + (CFG.scarDiameterM[1] - CFG.scarDiameterM[0]) * R()) / 2, R(), born, 1);
      this.scar.sSlope.setXY(sk, slopeX, slopeZ);
      for (const name in this.scar) this.scar[name].needsUpdate = true;
      this.scarMesh.visible = true;
      s.mesh.visible = true;
    }

    // толчок обратно пропорционален расстоянию: в 100 м ощутимый, в 1000 м еле заметный, дальше 1200 м нет
    _quake(distM) {
      if (distM >= CFG.shakeM) return;
      const k = Math.min(1, 100 / Math.max(1, distM)) * Math.min(1, (CFG.shakeM - distM) / 200);
      const q = this.quake;
      if (q.t < q.dur && q.amp * (1 - q.t / q.dur) > k) return; // более сильный толчок ещё идёт
      q.t = 0;
      q.amp = k;
      q.dur = CFG.shakeSec[0] + (CFG.shakeSec[1] - CFG.shakeSec[0]) * k;
    }

    // поворот поверх уже выставленной камеры: на следующем кадре lookAt задаёт её заново, поэтому ничего не накапливается
    shake(camera, simDt) {
      const q = this.quake;
      if (simDt <= 0 || q.t >= q.dur) return;
      q.t += simDt;
      const u = Math.min(1, q.t / q.dur), a = CFG.shakeRad * q.amp * (1 - u) * (1 - u);
      camera.rotateX(a * Math.sin(q.t * 140));
      camera.rotateY(a * 0.7 * Math.sin(q.t * 105 + 1.3));
      camera.updateMatrixWorld();
    }

    // simDt — время симуляции; listen(distM) вызывается, когда звук долетел до камеры
    update(simDt, camera, windMs, listen, instant) {
      if (!this.alive) return;
      if (simDt > 0) {
        this.clock += simDt;
        for (let i = 0; i < CFG.pool; i++) {
          const s = this.slots[i];
          if (!s.mesh.visible) continue;
          if (s.out >= 0) { // вытесненный: плавно в ноль, и только потом место свободно
            s.out += simDt / CFG.fadeSec;
            const u = Math.min(1, s.out);
            s.fade.value = 1 - u * u * (3 - 2 * u);
          }
          if (s.out >= 1 || this.clock > s.end) { s.mesh.visible = false; this.alive--; continue; }
          if (s.sound < 0) continue;
          // фронт волны догоняет камеру там, где она сейчас; замедленная съёмка — удар сразу (как у перехватов)
          s.age += simDt;
          const distM = camera.position.distanceTo(s.at) / M, r = s.age * CFG.soundMs, first = s.prev < 0;
          const jumped = !first && Math.abs(distM - s.prev) > 8000;
          s.prev = distM;
          if (first) s.now = !!instant;
          s.sound = Math.max(0, distM - r) / CFG.soundMs;
          if (jumped && r - distM > 8000) { s.sound = -1; continue; }
          if (!s.now && r < distM) { if (s.age > 600) s.sound = -1; else s.end = Math.max(s.end, this.clock + s.sound + 0.5); continue; }
          s.sound = -1;
          this._quake(distM); // тряска приходит вместе с ударной волной, а не со вспышкой
          listen(distM, s.at);
        }
      }
      // по одному облаку за кадр: камера обошла его больше чем на 12° — порядок клубов заново
      this.turn = (this.turn + 1) % CFG.pool;
      const o = this.slots[this.turn];
      if (o.mesh.visible) {
        this.view.copy(o.at).sub(camera.position).normalize();
        if (this.view.x * o.vx + this.view.y * o.vy + this.view.z * o.vz < 0.978) {
          o.vx = this.view.x; o.vy = this.view.y; o.vz = this.view.z;
          this._sort(o);
        }
      }
      this.u.uClock.value = this.clock;
      this.u.uSunView.value.copy(this.u.uSunDir.value).transformDirection(camera.matrixWorldInverse);
      this.u.uWind.value.set(windMs, 0, windMs * 0.25);
      // вспышка издалека меньше и гаснет, чтобы не светилась пятном из космоса
      const last = this.slots[this.last];
      const km = camera.position.distanceTo(last.at) / (M * 1000);
      const f = Math.min(1, Math.max(0, (km - 3) / 27));
      this.u.uFlashAtt.value = 1 - f * f * (3 - 2 * f);
    }

    // Один раз, когда появляется звуковой контекст: в бою ничего не считается и не выделяется
    prepare(ctx) {
      if (this.buffers) return;
      this.buffers = bakeGradImpactBuffers(ctx, CFG.bakeCount);
      this.files = 0;
      Promise.all(CFG.files.map((f) => fetch(f)
        .then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
        .then((ab) => new Promise((res, rej) => ctx.decodeAudioData(ab, res, rej)))))
        .then((bufs) => { this.buffers = bufs; this.files = bufs.length; })
        .catch(() => {});
    }

    // air — звук перехвата (intercept-audio.js): удар о землю идёт по тому же закону громкости от расстояния
    // и через тот же ограничитель, что и запись «Железного купола», поэтому с одной дистанции они равны
    play(ctx, out, distM, air) {
      this.prepare(ctx);
      const now = ctx.currentTime;
      let free = -1;
      for (let i = 0; i < this.voices.length; i++) if (this.voices[i] <= now) free = i;
      if (distM > CFG.hearM) return;
      const C = window.INTERCEPT_AUDIO_CONFIG, cut = window.interceptAudioMath && window.interceptAudioMath.airCutoffHz;
      const S = C.samples['iron-dome'], ref = C.sampleRefDistKm, km = Math.max(0.05, distM / 1000);
      const edge = Math.max(0, Math.min(1, (S.maxAudibleDistKm - km) / (S.maxAudibleDistKm * 0.15)));
      const i = Math.floor(Math.random() * this.buffers.length);
      const vol = (S.boost || C.sampleBoost) * Math.min(1.4, S.baseGain * (1 + ref / S.refGainKm) / (1 + km / S.refGainKm)) * edge
        * (this.files ? CFG.drive[i] : 1);
      if (vol < 0.004) return;
      if (free < 0) { // все заняты: уступает самый тихий удар, ближний не теряется
        let q = 0;
        for (let k = 1; k < this.vAmp.length; k++) if (this.vAmp[k] < this.vAmp[q]) q = k;
        if (this.vAmp[q] >= vol) return;
        this.vGain[q].gain.setTargetAtTime(0, now, 0.01);
        this.vSrc[q].stop(now + 0.05);
        free = q;
      }
      const src = ctx.createBufferSource();
      src.buffer = this.buffers[i];
      src.playbackRate.value = 0.88 + Math.random() * 0.22; // залп не звучит одинаково
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = Math.min(20000, 20000 * cut(Math.max(ref, km)) / cut(ref));
      lp.Q.value = 0.5;
      const gain = ctx.createGain();
      gain.gain.value = vol;
      src.connect(lp);
      lp.connect(gain);
      gain.connect(air && air.sampleIn && air.ctx === ctx ? air.sampleIn : out);
      src.start(now);
      this.voices[free] = now + 1.2;
      this.vAmp[free] = vol; this.vGain[free] = gain; this.vSrc[free] = src;
    }

    reset() {
      for (const s of this.slots) {
        s.sound = -1; s.born = -1e9; s.end = 0; s.out = -1; s.fade.value = 1; s.mesh.visible = false;
        s.attr.iA.array.fill(0);
        s.attr.iA.needsUpdate = true;
      }
      this.alive = 0;
      this.last = 0;
      this.scar.sA.array.fill(0);
      this.scar.sA.needsUpdate = true;
      this.scarMesh.visible = false;
      this.scarNext = 0;
      this.quake.t = this.quake.dur = this.quake.amp = 0;
      this.next = 0;
      this.clock = 0;
    }
  }

  GroundImpact.CONFIG = CFG;
  window.GroundImpact = GroundImpact;
})();
