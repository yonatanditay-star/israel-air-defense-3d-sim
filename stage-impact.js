// Удар отработавшей ступени о землю на ~200 м/с: взрывчатки нет, только кинетика (10–15 кг тротила).
// Короткая вспышка и сноп искр, затем плотный столб пыли, грунта и сажи высотой ~30–40 м. Приём тот же, что в grad-explosion.js.
// k в spawn() — размер относительно целой ступени: мелкие обломки поднимают небольшое облачко.
(function () {
  const CFG = {
    pool: 14, // взрывов одновременно; сверх этого место берётся у самого старого
    lifeSec: 60, // к этому времени дым растаял до нуля
    glowSec: 1.5, glowRadiusM: 60, // оранжевый отсвет на земле
    waveSec: 0.42, waveRadiusM: 60, waveAlpha: 0.05, // воздушная ударная волна
    clods: 170, sparks: 240, embers: 0,
    scars: 48, scarRadiusM: [4.6, 5.8], scarLifeSec: 180, // след на земле исчезает вместе с обломками
    shadowSec: 45, groundM: 200, groundCells: 24 // тень и отсвет лежат на сетке по рельефу: половина стороны, м, и число клеток
  };
  const SCALE = 1;
  const M = SCALE / 4000; // метр эффекта в единицах сцены (1 ед. = 4 км)

  // Общая форма облака: одна и та же для дыма, самозатенения и тени на земле
  const SHAPE = `
    precision highp sampler3D;
    uniform sampler3D uVol; // R — крупные клубы, G — средние, B — мелкие, A — плавный шум
    uniform float uAge, uSeed;
    uniform vec3 uWind; // м/с
    uniform vec2 uSlope;
    float sat(float x) { return clamp(x, 0.0, 1.0); }
    float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
    // верх облака: рывок взрыва, затем подъём горячего клуба как корень из времени
    float topAt(float t) { return 13.5 * (1.0 - exp(-t / 0.2)) + 25.0 * (1.0 - exp(-t / 6.0)); }
    float capAt(float t) { return 6.0 * (1.0 - exp(-t / 0.07)) + 2.2 * smoothstep(0.1, 0.9, t) + 2.5 * (sqrt(t + 0.5) - 0.7071); }
    vec3 driftAt(float y, float t) { return uWind * (t * 0.30 * smoothstep(0.0, 1.0, y / max(topAt(t) * 0.8, 14.0))); }

    vec3 qGround; float wGround, wFan; // рисунок пыли привязан к земле, рисунок дыма летит вместе с клубом
    vec4 puff(vec3 q, float f, vec3 o) {
      if (wGround < 0.01) return texture(uVol, q * f + o);
      if (wGround > 0.99) return texture(uVol, qGround * f + o);
      return mix(texture(uVol, q * f + o), texture(uVol, qGround * f + o), wGround);
    }

    // расстояние до гладкой оболочки (м, внутри отрицательное); mat: 0 — копоть, 1 — пыль грунта
    float shell(vec3 p, out float mat, out vec3 q) {
      float t = uAge;
      p.y -= dot(uSlope, p.xz);
      p -= driftAt(p.y, t);
      float top = topAt(t), R = capAt(t), cy = max(top - R * 0.92, R * 0.42);
      // крупный изгиб, у каждого взрыва свой
      vec3 w = texture(uVol, p * 0.0062 + vec3(uSeed, uSeed * 1.7, 0.0)).aaa;
      w.x = texture(uVol, p * 0.0070 + vec3(uSeed * 2.3, 0.31, uSeed)).a;
      w.z = texture(uVol, p * 0.0070 + vec3(0.63, uSeed * 1.1, uSeed * 3.1)).a;
      vec3 b = (w - 0.5) * vec3(0.75, 0.5, 0.75) * R * smoothstep(0.0, 6.0, p.y + 3.0);
      vec3 c = p + b - vec3(0.0, cy, 0.0);
      // шапка: сплюснутый клуб, снизу подворачивается внутрь
      float roll = smoothstep(0.7, 4.0, t);
      vec3 e = c; e.y *= mix(0.95, 1.1, roll);
      float rho = length(c.xz);
      float cap = length(e) - R;
      float ring = length(vec2(rho - R * 0.62, c.y + R * 0.12)) - R * 0.52;
      cap = mix(cap, smin(ring, length(e * vec3(1.2, 1.0, 1.2)) - R * 0.95, R * 0.5), roll * 0.3);
      // ножка: сужается, пока шапка уходит вверх
      float hs = sat(p.y / max(cy, 1.0));
      float sr = mix(8.5, 7.4 + 0.12 * t, roll) * mix(1.15, 1.0, hs) + 1.6 * smoothstep(5.0, 25.0, t);
      vec3 sp = p + b * 0.75 * hs;
      float stem = max(max(length(sp.xz) - sr, p.y - cy), 13.0 * smoothstep(4.0, 11.0, t) - 1.0 - p.y);
      // пыль у земли: разбегается за секунду и оседает
      float dr = 23.0 * (1.0 - exp(-t / 0.38)) + 0.35 * t, dh = (1.6 + 2.3 * (1.0 - exp(-t / 0.7))) * (1.0 - 0.92 * smoothstep(3.0, 9.5, t));
      float dl = length(p.xz + b.xz * 0.8);
      float dust = (length(vec2(dl / max(dr, 1.0), p.y / dh)) - 1.0) * dh * 0.8;
      dust = max(dust, (dl - dr * 0.95) * 0.5);
      vec3 jp = vec3(p.x, max(p.y, 0.0) + 0.75 * pow(max(t - 0.7, 0.0), 1.35), p.z); float jl = length(jp);
      vec3 jd = jp / max(jl, 0.1);
      float tongue = texture(uVol, jd * 0.42 + vec3(uSeed * 5.0, uSeed * 9.0, uSeed * 3.0)).a;
      float reachJ = 31.0 * (1.0 - exp(-t / 0.22)) * (1.0 + 0.10 * smoothstep(0.5, 5.0, t)) * smoothstep(0.30, 0.72, tongue) * mix(0.45, 1.0, jd.y) + 1.0;
      float fan = (jl - reachJ) * 0.42;
      float hot = smin(cap, stem, 5.0);
      wFan = smoothstep(-3.0, 3.0, min(hot, dust) - fan) * smoothstep(5.0, 15.0, jl) * (1.0 - exp(-pow(max(t - 0.6, 0.0) / 2.3, 1.4))); // доля растаявшей пыли веера
      dust += 7.0 * smoothstep(4.0, 10.0, t);
      dust = smin(dust, fan + 9.0 * smoothstep(4.0, 9.0, t) + 3.0 * smoothstep(3.0, 9.0, t), 2.0 + 2.0 * smoothstep(0.5, 3.0, t));
      float d = smin(hot, dust, 3.5);
      mat = sat(0.52 + smoothstep(-5.0, 9.0, hot - dust) + 0.5 * (1.0 - smoothstep(1.0, 13.0, p.y)) + 0.22 * roll * (1.0 - hs));
      // координаты шума: растут вместе с облаком и проворачиваются по вихревому кольцу
      float grow = R / 12.0;
      float ang = 0.05 * (1.0 - exp(-t / 2.5)) * exp(-pow(length(vec2(rho - R * 0.6, c.y)) / (R * 1.5), 2.0)) * smoothstep(0.0, R * 0.55, rho);
      vec2 dir = c.xz / max(rho, 0.01), k = vec2(rho - R * 0.6, c.y);
      k = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * k;
      wGround = smoothstep(-2.0, 4.0, hot - dust);
      qGround = p * vec3(pow(23.0 / max(dr, 4.0), 0.8), 1.0, pow(23.0 / max(dr, 4.0), 0.8)) + vec3(uSeed * 29.0, uSeed * 61.0, uSeed * 43.0);
      vec3 rolled = vec3(dir.x * (k.x + R * 0.6), k.y, dir.y * (k.x + R * 0.6)) - b * 0.7;
      q = rolled / max(pow(grow, 0.6), 0.6) + vec3(uSeed * 71.0, uSeed * 37.0, uSeed * 53.0);
      return d;
    }
    float ampAt() { return mix(2.3, 4.2, smoothstep(0.2, 5.0, uAge)) + 1.8 * smoothstep(5.0, 16.0, uAge); }
    // плотность без мелких деталей: для теней
    float coarse(vec3 p) {
      float mat; vec3 q;
      float d = shell(p, mat, q);
      if (d > 7.0) return 0.0;
      d += (0.52 - puff(q, 0.021, vec3(0.0)).r) * ampAt() * 2.1;
      return sat(-d * 0.42) * (1.0 - wFan);
    }
    float fadeAt(float t) { return 1.0 - smoothstep(14.0, ${CFG.lifeSec.toFixed(1)}, t); }
  `;

  const VOL_VERT = `
    uniform vec3 uBound; // высота центра, радиус охвата, —
    uniform vec3 uDrift;
    uniform float uPull; // сдвиг щита вдоль луча зрения: место на экране то же, меняется только глубина (blast-view.js)
    varying vec3 vRay; // мировое направление из камеры, м
    varying vec3 vCam; // камера относительно точки удара, м
    #include <common>
    #include <logdepthbuf_pars_vertex>
    uniform float uU;
    #define U uU
    void main() {
      mat3 toWorld = transpose(mat3(viewMatrix));
      vec3 o = modelViewMatrix[3].xyz / U; // точка удара в осях камеры, посчитана на процессоре с двойной точностью
      vec3 c = o + mat3(viewMatrix) * (vec3(0.0, uBound.x, 0.0) + uDrift);
      float D = length(c), R = uBound.y;
      vec3 f = c / D;
      vec3 r = normalize(abs(f.y) < 0.95 ? cross(f, vec3(0.0, 1.0, 0.0)) : cross(f, vec3(1.0, 0.0, 0.0))), u = cross(r, f);
      vec3 p;
      if (D > R * 1.15) { // щит стоит перед облаком: машины внутри облака закрыты, холм перед ним закрывает само облако
        float front = D - R;
        p = f * front + (r * position.x + u * position.y) * front * R / sqrt(D * D - R * R) * 1.03;
      } else p = vec3(position.xy * 60.0, -4.0); // камера внутри облака
      vRay = toWorld * p;
      vCam = -(toWorld * o);
      gl_Position = projectionMatrix * vec4(p * U * uPull, 1.0);
      #include <logdepthbuf_vertex>
    }`;

  const VOL_FRAG = `
    ${SHAPE}
    uniform vec3 uSunDir, uBound, uDrift;
    uniform float uFade, uSteps;
    varying vec3 vRay, vCam;
    #include <common>
    #include <logdepthbuf_pars_fragment>
    // цвет раскалённой копоти: от тёмно-красного до почти белого
    vec3 heatColor(float x) {
      vec3 c = mix(vec3(0.32, 0.018, 0.0), vec3(1.35, 0.20, 0.012), smoothstep(0.08, 0.36, x));
      c = mix(c, vec3(3.0, 0.95, 0.10), smoothstep(0.32, 0.62, x));
      c = mix(c, vec3(6.5, 4.4, 1.7), smoothstep(0.6, 0.86, x));
      return mix(c, vec3(13.0, 11.5, 8.5), smoothstep(0.85, 1.1, x)) * smoothstep(0.03, 0.22, x);
    }
    float phase(float c, float g) { float k = 1.0 + g * g - 2.0 * g * c; return (1.0 - g * g) / (k * sqrt(k)); }
    void main() {
      #include <logdepthbuf_fragment>
      float t = uAge;
      vec3 rd = normalize(vRay), ro = vCam;
      vec3 bc = vec3(0.0, uBound.x, 0.0) + uDrift;
      vec3 oc = ro - bc;
      float b = dot(oc, rd), h = b * b - dot(oc, oc) + uBound.y * uBound.y;
      if (h <= 0.0) discard;
      h = sqrt(h);
      float s0 = max(0.0, -b - h), s1 = -b + h;
      // земля: плоскость с уклоном местности
      vec3 gn = vec3(-uSlope.x, 1.0, -uSlope.y);
      float gd = dot(rd, gn), gh = dot(ro, gn) + 0.15;
      if (gd < -1e-5 && gh > 0.0) s1 = min(s1, -gh / gd);
      if (s1 <= s0) discard;
      float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      float day = smoothstep(-0.1, 0.25, uSunDir.y);
      vec3 sunC = mix(vec3(2.5, 1.35, 0.7), vec3(2.75, 2.5, 2.15), smoothstep(0.05, 0.5, uSunDir.y)) * day;
      vec3 skyC = mix(vec3(0.010, 0.013, 0.022), vec3(0.42, 0.56, 0.80), day);
      vec3 bounce = mix(vec3(0.006, 0.006, 0.007), vec3(0.26, 0.23, 0.18), day);
      float mu = dot(rd, uSunDir);
      float ph = mix(phase(mu, 0.45), phase(mu, -0.15), 0.6) * 0.62;
      float heat = 0.8 * exp(-pow(t / 0.17, 1.5)); // остывание огня
      float R = capAt(t), top = topAt(t), cy = max(top - R * 0.92, R * 0.42);
      vec3 fc = vec3(0.0, cy * 0.8, 0.0) + driftAt(cy, t);
      float amp = ampAt(), fade = fadeAt(t) * uFade;
      float thick = 1.05 * mix(1.0, 0.10, smoothstep(3.0, 30.0, t)) * fade; // поглощение, 1/м
      float soft = mix(0.75, 2.6, smoothstep(4.0, 30.0, t));
      vec3 acc = vec3(0.0);
      float T = 1.0, s = s0, base = (uBound.y * 2.0) / uSteps;
      s += jit * base * 0.7;
      for (int i = 0; i < 110; i++) {
        if (s >= s1 || T < 0.012) break;
        vec3 p = ro + rd * s;
        float mat; vec3 q;
        float d0 = shell(p, mat, q);
        if (d0 > amp * 1.25 + 0.6) { s += max(d0 - amp * 1.1, base * 0.55); continue; }
        // «цветная капуста»: крупные клубы, на них средние и мелкие
        vec4 n1 = puff(q, 0.021, vec3(0.0));
        vec4 n2 = puff(q, 0.052, vec3(n1.a * 0.05 + 0.37));
        float carve = (0.52 - n1.r) * 2.1 + (0.5 - n2.g) * 0.95;
        carve = max(carve, -0.8);
        float am = amp * mix(1.0, 0.62, mat);
        float d = d0 + carve * am;
        float st = base * 0.5;
        if (d < 1.7) {
          vec4 n3 = puff(q, 0.135, n2.a * 0.08 + vec3(0.0, -0.003 * t, 0.0));
          float fine = (0.5 - n3.b) * 0.42 + (0.5 - n3.a) * 0.22;
          d += fine * am * mix(0.75, 1.0, smoothstep(0.3, 3.0, t));
          float dens = sat(-d / soft);
          if (dens > 0.003) {
            // самозатенение: пять проб к Солнцу
            float tau = 0.0, ls = 1.1;
            vec3 lp = p;
            if (day > 0.01) for (int k = 0; k < 5; k++) { lp += uSunDir * ls; tau += coarse(lp) * ls; ls *= 1.75; }
            tau *= thick * 1.35;
            float ex = thick * dens * (1.0 - wFan) * mix(1.0, 0.34 * (1.0 - 0.75 * smoothstep(2.0, 11.0, t)), mat);
            // многократное рассеяние: глубокие слои светлеют, а не чернеют
            float sun = exp(-tau) * 0.95 + exp(-tau * 0.28) * 0.20 + exp(-tau * 0.07) * 0.03;
            float crease = sat(0.5 - d * 0.11 + (n1.r - 0.5) * 0.9 + (n2.g - 0.5) * 0.7 + (n3.b - 0.5) * 0.45); // 1 — гребень клуба, 0 — щель
            float open = sat(1.15 + d0 / (R * 0.8 + 2.0));
            float ao = mix(0.34, 1.0, pow(sat(carve * -0.42 + 0.42 + fine * -0.5), 1.2)) * mix(0.55, 1.0, open);
            vec3 soot = mix(vec3(0.210, 0.180, 0.140), vec3(0.290, 0.253, 0.202), smoothstep(1.0, 14.0, t) * 0.75 + 0.25 * n2.a);
            vec3 soil = mix(vec3(0.295, 0.237, 0.165), vec3(0.405, 0.333, 0.238), n2.a); // сухая светлая земля
            vec3 alb = mix(soot, soil, mat);
            float up = sat(0.5 + 0.5 * (p.y - cy * 0.7) / max(R, 1.0));
            vec3 L = sunC * sun * ph * 2.1 * mix(0.55, 1.0, ao) + skyC * ao * mix(0.45, 1.05, up) + bounce * ao * (1.0 - up);
            // огонь: самый яркий в глубине и в щелях, гребни уже закоптились
            float fuel = sat(1.0 - mat * 1.15) * smoothstep(-1.0, 4.0, p.y + 2.0 * n1.a);
            float inner = sat(-d / (R * 0.42)), tongue = n2.a * 0.6 + n1.a * 0.6;
            float young = 1.0 - smoothstep(0.03, 0.18, t);
            float x = heat * (1.18 + 0.42 * young) * mix(0.22 + 1.15 * tongue * (0.4 + 0.8 * inner) + 0.55 * (0.5 - n2.g) + 0.45 * (0.5 - n1.r), 1.0, young * 0.72);
            x -= (1.0 - young) * (0.10 + 0.22 * smoothstep(0.4, 1.6, t)) * smoothstep(0.3, 0.85, n1.r * 0.6 + n2.g * 0.5);
            x *= mix(1.0, fuel, smoothstep(0.02, 0.1, t));
            vec3 em = heatColor(x);
            // огонь освещает соседний дым и пыль
            float fd = length(p - fc) / (R + 3.0);
            vec3 fireL = vec3(3.4, 0.95, 0.13) * pow(heat, 1.35) * 3.4 / (0.6 + fd * fd * 3.0) * mix(0.35, 1.0, ao);
            vec3 src = alb * (L + fireL) + em * mix(1.0, 0.75, mat);
            float a = 1.0 - exp(-ex * st * (1.0 + 1.4 * sat(x) * young));
            acc += src * a * T;
            T *= 1.0 - a;
            st = base * mix(0.5, 0.62, sat(1.0 - T));
          }
        }
        s += max(st, d * 0.45);
      }
      float al = 1.0 - T;
      if (al < 0.004) discard;
      // плёночная кривая: яркое ядро выгорает в белый, как на камере
      vec3 c = acc / max(al, 1e-3);
      c = c * (1.0 + c * 0.06) / (1.0 + c * 0.62) ;
      c = pow(max(c, 0.0), vec3(1.0 / 2.2));
      c = min(c, vec3(1.0));
      gl_FragColor = vec4(c * al, al);
    }`;

  // Земля вокруг: тень облака по его настоящей форме и оранжевый отсвет огня
  const GROUND_VERT = `
    attribute float aH; // высота настоящего рельефа над точкой удара, м
    uniform float uOcc; // дальний край техники перед пятном, ед. сцены (blast-view.js)
    varying vec3 vG;
    #include <common>
    #include <logdepthbuf_pars_vertex>
    uniform float uU;
    #define U uU
    void main() {
      vG = vec3(position.x, aH, position.y);
      vec4 mv = modelViewMatrix * vec4((vG + vec3(0.0, 0.6, 0.0)) * U, 1.0);
      // сдвиг к камере вдоль луча зрения: место на экране то же, а крупные грани рельефа тень не срезают
      mv.xyz *= 1.0 - min(0.2, 25.0 / max(length(mv.xyz) / U, 1.0));
      if (uOcc > 0.0) mv.xyz *= min(1.0, uOcc / length(mv.xyz));
      gl_Position = projectionMatrix * mv;
      #include <logdepthbuf_vertex>
    }`;
  const GROUND_FRAG = `
    ${SHAPE}
    uniform vec3 uSunDir;
    uniform float uFade, uSize;
    varying vec3 vG;
    #include <common>
    #include <logdepthbuf_pars_fragment>
    void main() {
      #include <logdepthbuf_fragment>
      float t = uAge, r = length(vG.xz);
      if (r > uSize) discard;
      float rim = 1.0 - smoothstep(0.72, 1.0, r / uSize);
      float day = smoothstep(-0.1, 0.25, uSunDir.y);
      float sh = 0.0;
      if (uSunDir.y > 0.04 && t > 0.05 && t < ${CFG.shadowSec.toFixed(1)}) {
        float tau = 0.0, top = topAt(t) + 9.0, jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        vec3 g = vG, st = uSunDir * min(max(top - g.y, 1.0) / uSunDir.y, 170.0) / 22.0;
        for (int i = 0; i < 22; i++) tau += coarse(g + st * (float(i) + jit));
        sh = (1.0 - exp(-tau * length(st) * 0.22 * mix(1.0, 0.12, smoothstep(3.0, 30.0, t)))) * 0.62 * day * fadeAt(t);
      }
      // отсвет: спадает с расстоянием, дрожит вместе с огнём
      float fire = 0.5 * exp(-pow(t / 0.13, 1.2)) * smoothstep(0.0, 0.02, t) * (0.9 + 0.1 * sin(t * 41.0 + uSeed * 9.0));
      float hgt = 7.0 + 9.0 * sat(t);
      float lum = 230.0 * hgt / pow(r * r + hgt * hgt, 1.12);
      vec3 glow = mix(vec3(1.0, 0.40, 0.09), vec3(1.0, 0.72, 0.36), exp(-t / 0.09)) * lum * fire * mix(0.95, 0.52, day);
      glow = 1.0 - exp(-glow);
      sh *= 1.0 - 0.8 * sat(fire * 1.5);
      sh *= 0.55; // пыль светлая и рыхлая, густой чёрной тени под ней нет
      gl_FragColor = vec4(glow * rim * uFade, sh * rim * uFade);
      if (max(max(gl_FragColor.r, gl_FragColor.g), gl_FragColor.a) < 0.004) discard;
    }`;

  // Комья грунта, обломки, искры, горящие капли и ударная волна
  const BIT_VERT = `
    attribute vec3 iVel;
    attribute vec4 iA; // рождение, жизнь, тип, случайное
    attribute vec2 iB; // радиус, торможение
    uniform float uAge;
    uniform vec3 uWind;
    varying vec2 vUv;
    varying vec4 vI;
    varying float vH;
    #include <common>
    #include <logdepthbuf_pars_vertex>
    uniform float uU;
    #define U uU
    void main() {
      float age = uAge - iA.x;
      vUv = position.xy;
      vI = vec4(age / max(iA.y, 0.001), iA.z, iA.w, age);
      vH = 1.0;
      if (age < 0.0 || age >= iA.y) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      if (iA.z > 3.5) { // ударная волна
        float u = age / iA.y, r = ${CFG.waveRadiusM.toFixed(1)} * (1.0 - pow(1.0 - u, 1.7)) + 4.0;
        vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float D = length(mv.xyz) / U;
        if (D < r * 1.2) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        mv.xy += position.xy * r * U;
        vH = ((inverse(viewMatrix) * mv).y - (modelMatrix[3].y)) / U / r;
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
        return;
      }
      float tau = iB.y, k = 1.0 - exp(-age / tau);
      vec3 p = iVel * tau * k, v = iVel * exp(-age / tau);
      p.y += 1.0 - 9.8 * tau * (age - tau * k);
      v.y -= 9.8 * tau * k;
      if (p.y < 0.0 || (iA.z != 1.0 && uAge < 0.9 && length(p) < 10.5)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      vec4 mv = modelViewMatrix * vec4(p * U, 1.0);
      vec2 dv = (mat3(viewMatrix) * v).xy;
      float sp = length(dv);
      vec2 dir = sp > 0.01 ? dv / sp : vec2(0.0, 1.0);
      float D = length(mv.xyz) / U;
      float r = max(iB.x, iA.z > 0.5 ? D * 0.00055 : 0.0); // искра не тоньше полупикселя
      float len = iA.z > 0.5 ? max(r, sp * 0.016) : r * (1.0 + 0.012 * sp); // смаз за время кадра
      mv.xy += (dir * position.x * len + vec2(-dir.y, dir.x) * position.y * r) * U;
      gl_Position = projectionMatrix * mv;
      #include <logdepthbuf_vertex>
    }`;
  const BIT_FRAG = `
    uniform vec3 uSunDir;
    uniform float uFade, uAge;
    varying vec2 vUv;
    varying vec4 vI;
    varying float vH;
    #include <common>
    #include <logdepthbuf_pars_fragment>
    void main() {
      #include <logdepthbuf_fragment>
      float d = length(vUv), day = smoothstep(-0.1, 0.25, uSunDir.y);
      if (d > 1.0) discard;
      if (vI.y > 3.5) {
        float rim = smoothstep(0.80, 0.955, d) * (1.0 - smoothstep(0.965, 1.0, d));
        float a = pow(rim, 1.5) * ${CFG.waveAlpha.toFixed(2)} * pow(1.0 - vI.x, 1.3) * smoothstep(0.0, 0.08, vH) * mix(0.15, 1.0, day) * uFade;
        gl_FragColor = vec4(vec3(0.92, 0.94, 0.97) * a, a);
        return;
      }
      if (vI.y < 0.5) { // ком грунта или обломок
        float ang = atan(vUv.y, vUv.x), a = 1.0 - smoothstep(0.62, 0.86, d + 0.16 * sin(ang * 3.0 + vI.z * 40.0) + 0.09 * sin(ang * 7.0 + vI.z * 90.0));
        vec3 c = mix(vec3(0.16, 0.135, 0.105), vec3(0.36, 0.30, 0.23), vI.z * 0.6 + 0.4 * (vUv.y * 0.5 + 0.5)) * mix(0.05, 1.0, day);
        c += vec3(1.0, 0.42, 0.10) * exp(-uAge / 0.12) * 0.55;
        a *= (1.0 - smoothstep(0.85, 1.0, vI.x)) * uFade;
        gl_FragColor = vec4(c * a, a);
        return;
      }
      float body = pow(1.0 - abs(vUv.y), 1.6) * pow(1.0 - abs(vUv.x), 0.7);
      vec3 hot = mix(vec3(1.0, 0.93, 0.72), vec3(1.0, 0.36, 0.05), smoothstep(0.0, 0.6, vI.x));
      gl_FragColor = vec4(hot * body * 2.4 * pow(1.0 - vI.x, 0.8) * uFade, 0.0);
    }`;

  // Гарь и разбросанный грунт
  const SCAR_FRAG = `
    precision highp sampler3D;
    uniform sampler3D uVol;
    uniform vec3 uSunDir;
    varying vec2 vUv;
    varying vec2 vInfo;
    #include <common>
    #include <logdepthbuf_pars_fragment>
    void main() {
      #include <logdepthbuf_fragment>
      float d = length(vUv), seed = vInfo.x;
      vec3 q = vec3(vUv * 0.33, seed * 3.7);
      vec4 n = texture(uVol, q), n2 = texture(uVol, q * 2.7 + 0.2);
      float dd = d + (n.a - 0.5) * 0.34 + (n2.a - 0.5) * 0.16;
      float a = pow(smoothstep(0.92, 0.10, dd), 1.25) * (1.0 - smoothstep(0.55, 0.98, d)) * 0.52 * vInfo.y; // мягкое пятно без лучей
      if (a < 0.01) discard;
      vec3 col = mix(vec3(0.115, 0.098, 0.080), vec3(0.27, 0.22, 0.16), smoothstep(0.1, 0.8, dd + (n2.r - 0.5) * 0.35));
      float pit = 1.0 - smoothstep(0.16, 0.30, d + (n2.a - 0.5) * 0.12); // неглубокая вмятина ~3 м
      float lip = smoothstep(0.20, 0.30, d) * (1.0 - smoothstep(0.32, 0.46, d));
      col = mix(col, vec3(0.085, 0.074, 0.062), pit * 0.7) + lip * vec3(0.05, 0.040, 0.028) * (0.6 + 0.8 * n2.r);
      col *= mix(0.10, 1.0, smoothstep(-0.1, 0.25, uSunDir.y));
      gl_FragColor = vec4(col, a);
    }`;
  const SCAR_VERT = `
    attribute vec3 sPos;
    attribute vec4 sA; // радиус, случайное, рождение, занят
    attribute vec2 sSlope;
    uniform float uClock;
    varying vec2 vUv, vInfo;
    #include <common>
    #include <logdepthbuf_pars_vertex>
    uniform float uU;
    #define U uU
    void main() {
      if (sA.w < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      vUv = position.xy;
      vInfo = vec2(sA.y, smoothstep(0.05, 0.4, uClock - sA.z) * (1.0 - smoothstep(${(CFG.scarLifeSec - 8).toFixed(1)}, ${CFG.scarLifeSec.toFixed(1)}, uClock - sA.z)));
      vec2 xz = position.xy * sA.x * U;
      gl_Position = projectionMatrix * viewMatrix * vec4(sPos + vec3(xz.x, dot(sSlope, xz), xz.y), 1.0);
      #include <logdepthbuf_vertex>
    }`;

  // Бесшовный трёхмерный шум: три размера клубов (перевёрнутый Ворли) и плавный шум. Считается один раз, со своим генератором
  function makeVolume() {
    const T = window.THREE, N = 64, data = new Uint8Array(N * N * N * 4);
    let sd = 20261225;
    const rnd = () => { sd = (sd * 1664525 + 1013904223) >>> 0; return sd / 4294967296; };
    const field = new Float32Array(N * N * N);
    const norm = (ch) => {
      const hist = Float32Array.from(field).sort(), lo = hist[Math.floor(hist.length * 0.01)], hi = hist[Math.floor(hist.length * 0.99)];
      for (let i = 0; i < field.length; i++) data[i * 4 + ch] = Math.round(Math.max(0, Math.min(1, (field[i] - lo) / (hi - lo))) * 255);
    };
    const worley = (cells, amp) => {
      const n = cells * cells * cells, P = Float32Array.from({ length: n * 3 }, rnd);
      for (let z = 0, o = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, o++) {
        const fx = x / N * cells, fy = y / N * cells, fz = z / N * cells, ix = fx | 0, iy = fy | 0, iz = fz | 0;
        let best = 9;
        for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
          const k = (((iz + c + cells) % cells) * cells + (iy + b + cells) % cells) * cells + (ix + a + cells) % cells;
          const dx = ix + a + P[k * 3] - fx, dy = iy + b + P[k * 3 + 1] - fy, dz = iz + c + P[k * 3 + 2] - fz, q = dx * dx + dy * dy + dz * dz;
          if (q < best) best = q;
        }
        field[o] += (1 - Math.sqrt(best)) * amp;
      }
    };
    const smooth = (cells, amp) => {
      const G = Float32Array.from({ length: cells * cells * cells }, rnd);
      const at = (x, y, z) => G[((z % cells) * cells + (y % cells)) * cells + (x % cells)];
      for (let z = 0, o = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, o++) {
        const fx = x / N * cells, fy = y / N * cells, fz = z / N * cells, ix = fx | 0, iy = fy | 0, iz = fz | 0;
        const s = (v) => v * v * (3 - 2 * v), u = s(fx - ix), v = s(fy - iy), w = s(fz - iz);
        const l = (a, b, k) => a + (b - a) * k;
        const p = (k) => l(l(at(ix, iy, iz + k), at(ix + 1, iy, iz + k), u), l(at(ix, iy + 1, iz + k), at(ix + 1, iy + 1, iz + k), u), v);
        field[o] += l(p(0), p(1), w) * amp;
      }
    };
    field.fill(0); worley(4, 1); worley(8, 0.32); norm(0);
    field.fill(0); worley(5, 1); worley(10, 0.4); norm(1);
    field.fill(0); worley(7, 1); worley(14, 0.5); norm(2);
    field.fill(0); smooth(4, 1); smooth(8, 0.55); smooth(16, 0.3); norm(3);
    const tex = new T.DataTexture3D(data, N, N, N);
    tex.format = T.RGBAFormat;
    tex.type = T.UnsignedByteType;
    tex.wrapS = tex.wrapT = tex.wrapR = T.RepeatWrapping;
    tex.magFilter = tex.minFilter = T.LinearFilter;
    tex.unpackAlignment = 1;
    tex.needsUpdate = true;
    return tex;
  }

  class StageImpact {
    constructor(scene, sunDirUniform, volume = null) {
      const T = window.THREE;
      this.vol = volume || { value: makeVolume() };
      this.sun = sunDirUniform;
      this.clock = 0;
      this.alive = 0;
      this.next = 0;
      this.group = new T.Group();
      this.group.renderOrder = 31; // после моделей установок, как и дым «Града»
      scene.add(this.group);
      const quad = new T.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0], 3);
      const blend = { transparent: true, depthWrite: false, depthTest: true, side: T.DoubleSide, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor };
      const flat = new T.BufferGeometry();
      flat.setAttribute('position', quad);
      // сетка земли: у точки удара клетки мельче, к краям крупнее
      const G = CFG.groundCells, gp = [], gi = [];
      const at = (i) => { const k = (i / G) * 2 - 1; return Math.sign(k) * Math.pow(Math.abs(k), 1.5) * CFG.groundM; };
      for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) {
        gp.push(at(i), at(j), 0);
        if (i < G && j < G) { const a = j * (G + 1) + i, b = a + G + 1; gi.push(a, b, a + 1, b, b + 1, a + 1); }
      }
      this.groundPos = new T.Float32BufferAttribute(gp, 3);
      const N = CFG.clods + CFG.sparks + CFG.embers + 1;
      this.slots = [];
      for (let k = 0; k < CFG.pool; k++) {
        const u = {
          uVol: this.vol, uSunDir: sunDirUniform, uAge: { value: 0 }, uSeed: { value: 0 }, uWind: { value: new T.Vector3() }, uSlope: { value: new T.Vector2() },
          uBound: { value: new T.Vector3() }, uDrift: { value: new T.Vector3() }, uFade: { value: 1 }, uSteps: { value: 64 }, uSize: { value: CFG.glowRadiusM },
          uPull: { value: 1 }, uOcc: { value: 0 }, uLow: { value: null }, uLowR: { value: new T.Vector4() }, uU: { value: M }
        };
        const mk = (geo, vs, fs, order) => {
          const m = new T.Mesh(geo, new T.ShaderMaterial(Object.assign({ uniforms: u, vertexShader: vs, fragmentShader: fs }, blend)));
          m.frustumCulled = false; m.visible = false; m.renderOrder = order;
          this.group.add(m);
          return m;
        };
        const bits = new T.InstancedBufferGeometry();
        bits.setAttribute('position', quad);
        const attr = {};
        for (const [name, size] of [['iVel', 3], ['iA', 4], ['iB', 2]]) {
          attr[name] = new T.InstancedBufferAttribute(new Float32Array(N * size), size);
          attr[name].setUsage(T.DynamicDrawUsage);
          bits.setAttribute(name, attr[name]);
        }
        bits.instanceCount = N;
        const land = new T.BufferGeometry();
        land.setAttribute('position', this.groundPos);
        land.setAttribute('aH', new T.BufferAttribute(new Float32Array(this.groundPos.count), 1).setUsage(T.DynamicDrawUsage));
        land.setIndex(gi);
        const s = { u, attr, born: 0, on: false, ground: mk(land, GROUND_VERT, GROUND_FRAG, 23.3), smoke: mk(flat, VOL_VERT, VOL_FRAG, 23.6), bits: mk(bits, BIT_VERT, BIT_FRAG, 23.7), pos: new T.Vector3(), losCam: new T.Vector3(), losAt: -1, heightAt: null };
        s.hid = false;
        s.low = window.BlastView ? mk(flat, VOL_VERT, window.BlastView.FRAG, 23.6) : null; // то же облако, посчитанное в мелкой картинке
        this.slots.push(s);
      }
      const sg = new T.InstancedBufferGeometry();
      sg.setAttribute('position', quad);
      this.scar = {};
      for (const [name, size] of [['sPos', 3], ['sA', 4], ['sSlope', 2]]) {
        this.scar[name] = new T.InstancedBufferAttribute(new Float32Array(CFG.scars * size), size);
        sg.setAttribute(name, this.scar[name]);
      }
      sg.instanceCount = CFG.scars;
      this.uClock = { value: 0 };
      this.scarMesh = new T.Mesh(sg, new T.ShaderMaterial({
        uniforms: { uU: { value: M }, uClock: this.uClock, uVol: this.vol, uSunDir: sunDirUniform }, vertexShader: SCAR_VERT, fragmentShader: SCAR_FRAG,
        transparent: true, depthWrite: false, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
      }));
      this.scarMesh.frustumCulled = false;
      this.scarMesh.renderOrder = 6;
      this.scarMesh.visible = false;
      scene.add(this.scarMesh);
      this.scarNext = 0;
    }

    // x, y, z — точка удара; dirX, dirZ — куда летел снаряд; slopeX, slopeZ — уклон земли; heightAt(x, z) — высота рельефа
    spawn(x, y, z, dirX = 0, dirZ = 0, slopeX = 0, slopeZ = 0, heightAt = null, k = 1) {
      const R = Math.random, s = this.slots[this.next], m = M * k;
      s.m = m;
      this.next = (this.next + 1) % CFG.pool;
      if (!s.on) this.alive++;
      s.on = true;
      s.born = this.clock;
      s.pos.set(x, y, z);
      s.u.uSeed.value = R();
      s.u.uU.value = m;
      s.u.uSlope.value.set(slopeX, slopeZ);
      s.heightAt = heightAt;
      s.losAt = -1; // видимость проверяется в первом же кадре
      const land = s.ground.geometry.attributes.aH, gp = this.groundPos, h0 = heightAt ? heightAt(x, z) : 0;
      for (let j = 0; j < land.count; j++) {
        const px = gp.getX(j), pz = gp.getY(j);
        land.setX(j, heightAt ? (heightAt(x + px * m, z + pz * m) - h0) / m : slopeX * px + slopeZ * pz);
      }
      land.needsUpdate = true;
      const len = Math.hypot(dirX, dirZ) || 1, fx = dirX / len, fz = dirZ / len; // выброс чуть вытянут вперёд по полёту
      const A = s.attr;
      let i = 0;
      const put = (vx, vy, vz, born, life, type, r, tau) => {
        A.iVel.setXYZ(i, vx, vy, vz); A.iA.setXYZW(i, born, life, type, R()); A.iB.setXY(i, r, tau); i++;
      };
      for (let j = 0; j < CFG.clods; j++) {
        const az = R() * 6.283, el = 0.25 + 1.15 * Math.sqrt(R()), v = 8 + 27 * R() * R() + 7 * R();
        put(Math.cos(az) * Math.cos(el) * v + fx * 7, Math.sin(el) * v, Math.sin(az) * Math.cos(el) * v + fz * 7, 0.03 + 0.05 * R(), 3 + 5 * R(), 0, 0.10 + 0.34 * R() * R() * R(), 1.2 + 2.2 * R());
      }
      for (let j = 0; j < CFG.sparks; j++) {
        const az = R() * 6.283, el = 0.12 + 1.35 * Math.sqrt(R()), v = 22 + 48 * R() * R() + 14 * R();
        put(Math.cos(az) * Math.cos(el) * v + fx * 15, Math.sin(el) * v, Math.sin(az) * Math.cos(el) * v + fz * 15, 0.01 + 0.05 * R(), 0.16 + 0.42 * R(), 1, 0.075, 0.16 + 0.14 * R());
      }
      for (let j = 0; j < CFG.embers; j++) { // горящие капли и куски корпуса
        const az = R() * 6.283, el = 0.3 + 1.1 * R(), v = 16 + 26 * R();
        put(Math.cos(az) * Math.cos(el) * v + fx * 6, Math.sin(el) * v, Math.sin(az) * Math.cos(el) * v + fz * 6, 0.06 + 0.1 * R(), 0.9 + 2.0 * R(), 2, 0.10 + 0.10 * R(), 0.9 + 0.8 * R());
      }
      put(0, 0, 0, 0.012, CFG.waveSec, 4, 1, 1);
      for (const n in A) A[n].needsUpdate = true;
      for (const m of [s.ground, s.smoke, s.bits]) { m.position.set(x, y, z); m.updateMatrixWorld(); m.visible = true; }
      const q = this.scarNext;
      this.scarNext = (q + 1) % CFG.scars;
      this.scar.sPos.setXYZ(q, x, y, z);
      this.scar.sA.setXYZW(q, (CFG.scarRadiusM[0] + (CFG.scarRadiusM[1] - CFG.scarRadiusM[0]) * R()) * (0.3 + 0.7 * k), R(), this.clock, 1);
      this.scar.sSlope.setXY(q, slopeX, slopeZ);
      for (const n in this.scar) this.scar[n].needsUpdate = true;
      this.scarMesh.visible = true;
      this.scarAt = this.clock;
      return s;
    }

    update(simDt, camera, windMs) {
      if (!this.alive && !this.scarMesh.visible) return; // часы идут и после взрыва, пока на земле виден след
      if (simDt > 0) this.clock += simDt;
      this.uClock.value = this.clock;
      if (this.scarMesh.visible && this.clock - this.scarAt > CFG.scarLifeSec) this.scarMesh.visible = false;
      // Не успевает видеокарта — у облака вблизи меньше проб, вид почти тот же, а рывков нет
      const now = performance.now(), gap = now - (this.lastAt || now);
      this.lastAt = now;
      if (CFG.adapt !== false && this.alive && gap > 0 && gap < 250) {
        this.gap = (this.gap || 16) + (gap - (this.gap || 16)) * 0.12;
        this.ease = Math.max(0.5, Math.min(1, (this.ease || 1) + (this.gap > 21 ? -0.03 : this.gap < 17.5 ? 0.004 : 0)));
      } else if (!this.alive) this.ease = 1;
      const wind = windMs, crowd = (CFG.adapt === false ? 1 : this.ease || 1) * (this.alive > 10 ? 0.62 : this.alive > 5 ? 0.8 : 1); // залп: на каждый взрыв меньше проб
      for (const s of this.slots) {
        if (!s.on) continue;
        windMs = wind;
        const t = this.clock - s.born, u = s.u;
        if (t >= CFG.lifeSec) { s.on = false; s.ground.visible = s.smoke.visible = s.bits.visible = false; this.alive--; continue; }
        u.uAge.value = t;
        u.uWind.value.set((windMs * M) / s.m, 0, ((windMs * M) / s.m) * 0.25);
        // охват: те же законы роста, что в SHAPE, с запасом на рваный край
        const top = 13.5 * (1 - Math.exp(-t / 0.2)) + 25 * (1 - Math.exp(-t / 6));
        const cap = 6 * (1 - Math.exp(-t / 0.07)) + 2.2 + 2.5 * (Math.sqrt(t + 0.5) - 0.7071);
        windMs = u.uWind.value.x;
        const reach = t * 0.30 * windMs * 1.03, dust = 29 * (1 - Math.exp(-t / 0.38)) + 0.35 * t + 5;
        const H = top + 8, W = Math.max(dust, cap * 1.7 + 6);
        u.uBound.value.set(H * 0.45, Math.hypot(H * 0.55, W + reach * 0.5), 0);
        u.uDrift.value.set(reach * 0.5, 0, reach * 0.125);
        const D = camera.position.distanceTo(s.pos) / s.m;
        u.uSteps.value = Math.round((D > 4000 ? 24 : D > 1500 ? 38 : D > 600 ? 54 : 72) * crowd); // издалека облако мало на экране, хватает редких проб
        u.uSize.value = Math.max(CFG.glowRadiusM, 60 + 2.2 * top);
        s.smoke.renderOrder = 23.6 - D * 1e-7; // дальние раньше ближних
        s.ground.visible = t < CFG.shadowSec;
        // Грубые плитки карты местами выступают над настоящим рельефом и резали дым и тень ровными полосами.
        // Поэтому проверка глубины включается, только когда облако и правда закрыто горой.
        if (this.clock >= s.losAt || camera.position.distanceToSquared(s.losCam) > 25 * M * M) {
          s.losAt = this.clock + 0.3;
          s.losCam.copy(camera.position);
          s.hid = s.smoke.material.depthTest = s.ground.material.depthTest = this._hidden(s, camera.position, top);
        }
        s.bits.visible = t < 9;
      }
    }

    // есть ли между камерой и серединой облака рельеф выше луча больше чем на 8 м
    _hidden(s, cam, top) {
      if (!s.heightAt) return true;
      const tx = s.pos.x, ty = s.pos.y + top * 0.45 * s.m, tz = s.pos.z;
      const dist = Math.hypot(tx - cam.x, tz - cam.z), end = 1 - (60 * M) / Math.max(dist, 61 * M);
      for (let i = 1; i <= 24; i++) {
        const k = (i / 24) * end, x = cam.x + (tx - cam.x) * k, z = cam.z + (tz - cam.z) * k;
        if (s.heightAt(x, z) > cam.y + (ty - cam.y) * k + 8 * M) return true;
      }
      return false;
    }

    reset() {
      for (const s of this.slots) { s.on = false; s.ground.visible = s.smoke.visible = s.bits.visible = false; }
      this.alive = 0;
      this.scar.sA.array.fill(0);
      this.scar.sA.needsUpdate = true;
      this.scarMesh.visible = false;
    }
  }
  StageImpact.CONFIG = CFG;
  window.StageImpact = StageImpact;
})();
