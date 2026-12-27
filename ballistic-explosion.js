// Взрыв баллистической ракеты («Гадр», «Шахаб-3») на земле: огненный шар, вал грунта, грибовидное облако и ударная волна.
// Приём тот же, что во взрывах БПЛА и крылатой ракеты. Размеры в метрах «Гадра»; «Шахаб-3» крупнее на множитель scale. Время только simDt.
// Высота облака идёт к оценке Чёрча H = 92,6·W^0,25 м (для ~500 кг — около 440 м через минуту).
(function () {
  const CFG = {
    pool: 4,
    lifeSec: 150,
    glowRadiusM: 420,
    waveSec: 1.6, waveRadiusM: 560, waveAlpha: 0.34, // воздушная ударная волна
    soundMs: 343, shakeRad: 0.012, shakeRefM: 450, shakeMaxM: 3000, // толчок камеры, когда волна долетает
    clods: 420, clodSec: 14,
    scars: 12, scarRadiusM: [42, 50], scarStretch: 1.45,
    shadowSec: 80, groundM: 650, groundCells: 36
  };
  const M = 1 / 4000; // метр в единицах сцены до множителя экземпляра

  // Общая форма облака: одна и та же для дыма, самозатенения и тени на земле
  const SHAPE = `
    precision highp sampler3D;
    uniform sampler3D uVol; // R — крупные клубы, G — средние, B — мелкие, A — плавный шум
    uniform float uAge, uSeed;
    uniform vec3 uWind; // м/с
    uniform vec2 uSlope, uDir; // уклон земли; направление полёта (x, z)
    float sat(float x) { return clamp(x, 0.0, 1.0); }
    float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
    // верх облака: рывок взрыва, затем подъём горячего клуба как корень из времени
    float topAt(float t) { return 36.0 * (1.0 - exp(-t / 0.12)) + 52.0 * (sqrt(t + 0.4) - 0.6325); }
    float capAt(float t) { return 19.0 * (1.0 - exp(-t / 0.07)) + 9.0 * (sqrt(t + 0.5) - 0.7071); }
    // керосин летит дальше по ходу ракеты: шапка уходит вперёд и тормозит о воздух
    uniform float uFling; // сила выброса в сторону, у каждого взрыва своя
    float fwdAt(float t) { return uFling * (14.0 * (1.0 - exp(-t / 0.55)) + 6.0 * (1.0 - exp(-t / 5.0))); }
    vec3 driftAt(float y, float t) { return uWind * (t * 0.30 * smoothstep(0.0, 1.0, y / max(topAt(t) * 0.8, 24.0))); }

    vec3 qGround; float wGround; // рисунок пыли привязан к земле, рисунок дыма летит вместе с клубом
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
      float top = topAt(t), R = capAt(t), cy = max(top - R * 0.85, R * 0.45);
      vec3 w = texture(uVol, p * 0.0022 + vec3(uSeed, uSeed * 1.7, 0.0)).aaa;
      w.x = texture(uVol, p * 0.0025 + vec3(uSeed * 2.3, 0.31, uSeed)).a;
      w.z = texture(uVol, p * 0.0025 + vec3(0.63, uSeed * 1.1, uSeed * 3.1)).a;
      vec3 b = (w - 0.5) * vec3(0.6, 0.4, 0.6) * R * smoothstep(0.0, 14.0, p.y + 6.0);
      float fw = fwdAt(t);
      vec3 c = p + b - vec3(uDir.x * fw, cy, uDir.y * fw);
      // шляпка гриба: вихревое кольцо с куполом сверху
      float roll = smoothstep(0.8, 5.0, t);
      float rho = length(c.xz);
      float ball = length(c) - R;
      float ring = length(vec2(rho - R * 0.68, (c.y + R * 0.10) * 1.12)) - R * 0.50;
      float dome = (length(vec3(c.x, (c.y - R * 0.12) * 1.45, c.z)) - R * 0.86) * 0.8;
      float cap = mix(ball, smin(ring, dome, R * 0.35), roll);
      // ножка: широкая у земли, тоньше посередине, расширяется под шляпкой
      float hTop = max(cy - R * 0.20, 4.0);
      float hs = sat(p.y / hTop);
      vec2 ax = uDir * fw * hs * hs;
      float grown = 1.0 - exp(-(t + 0.03) / 0.10);
      float sr = R * (mix(0.86, 0.50, smoothstep(0.0, 0.45, hs)) + 0.16 * smoothstep(0.68, 1.0, hs)) * grown + 3.0 * smoothstep(2.0, 12.0, t);
      sr *= 1.0 - 0.10 * smoothstep(15.0, 60.0, t) * (1.0 - hs);
      float stem = max(length(p.xz + b.xz * 0.7 - ax) - sr, max(p.y - hTop, -p.y - 3.0));
      // выброс грунта: рваная корона, взлетает за секунду и опадает
      float jh = 46.0 * (1.0 - exp(-t / 0.28)) * (1.0 - 0.82 * smoothstep(1.3, 7.0, t)) + 0.5;
      float az = atan(p.z, p.x);
      float spike = 1.0 + 0.55 * (texture(uVol, vec3(cos(az) * 0.9, sin(az) * 0.9, uSeed * 5.0)).g - 0.45);
      float jr = 30.0 * (1.0 - exp(-t / 0.35)) + 1.0;
      vec3 je = vec3(p.x + b.x * 0.4, max(p.y, 0.0), p.z + b.z * 0.4) / vec3(jr, jh * spike, jr);
      float jet = (length(je) - 1.0) * min(jh, jr) * 0.7;
      // пылевой вал у земли: разбегается и долго оседает
      float dr = 82.0 * (1.0 - exp(-t / 0.7)) + 1.1 * t, dh = (4.0 + 9.0 * (1.0 - exp(-t / 1.3))) * (1.0 - 0.3 * smoothstep(10.0, 40.0, t));
      dr *= 0.62 + 0.80 * texture(uVol, vec3(cos(az) * 0.55, sin(az) * 0.55, uSeed * 3.0)).a;
      float dl = length(p.xz + b.xz * 1.5);
      float dust = (length(vec2(dl / max(dr, 1.0), p.y / dh)) - 1.0) * dh * 0.8;
      dust = smin(max(dust, (dl - dr * 0.95) * 0.5), jet, 7.0) + 8.0 * smoothstep(20.0, 55.0, t);
      float hot = smin(cap, stem, 10.0);
      float d = smin(hot, dust, 9.0);
      // копоть наверху, ножка из грунта
      mat = sat(smoothstep(-10.0, 18.0, hot - dust) + (1.0 - smoothstep(0.45, 1.05, p.y / max(cy, 8.0))) * smoothstep(0.15, 1.2, t) + 0.30 * smoothstep(4.0, 30.0, t));
      // рисунок: в шляпке проворачивается по кольцу, в ножке бежит вверх, в пыли привязан к земле
      float grow = R / 17.0;
      float ang = 0.30 * (1.0 - exp(-t / 7.0)) * exp(-pow(length(vec2(rho - R * 0.65, c.y)) / (R * 1.3), 2.0)) * smoothstep(0.0, R * 0.55, rho);
      vec2 dir = c.xz / max(rho, 0.01), k = vec2(rho - R * 0.65, c.y);
      k = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * k;
      wGround = smoothstep(-2.0, 6.0, hot - dust);
      float spread = pow(82.0 / max(dr, 14.0), 0.8);
      qGround = vec3(p.x * spread, p.y, p.z * spread) * 0.8 + vec3(uSeed * 29.0, uSeed * 61.0, uSeed * 43.0);
      vec3 rolled = vec3(dir.x * (k.x + R * 0.65), k.y, dir.y * (k.x + R * 0.65)) - b * 0.7;
      vec3 rising = vec3(p.x - ax.x, p.y - cy * 0.75, p.z - ax.y) - b * 0.5;
      float inCap = smoothstep(-R * 0.3, R * 0.5, stem - cap);
      q = mix(rising, rolled, inCap) * 0.72 / max(pow(grow, 0.6), 0.6) + vec3(uSeed * 71.0, uSeed * 37.0, uSeed * 53.0);
      return d;
    }
    float ampAt() { return mix(4.5, 9.5, smoothstep(0.2, 7.0, uAge)) + 4.0 * smoothstep(10.0, 40.0, uAge); }
    // плотность без мелких деталей: для теней
    float coarse(vec3 p) {
      float mat; vec3 q;
      float d = shell(p, mat, q);
      if (d > 10.0) return 0.0;
      d += (0.52 - puff(q, 0.0165, vec3(0.0)).r) * ampAt() * 2.1;
      return sat(-d * 0.42);
    }
    float fadeAt(float t) { return 1.0 - smoothstep(40.0, ${CFG.lifeSec.toFixed(1)}, t); }
  `;

  const VOL_VERT = `
    uniform vec3 uBound; // высота центра, радиус охвата, —
    uniform vec3 uDrift;
    uniform float uPull; // сдвиг щита вдоль луча зрения: место на экране то же, меняется только глубина (blast-view.js)
    varying vec3 vRay; // мировое направление из камеры, м
    varying vec3 vCam; // камера относительно точки удара, м
    #include <common>
    #include <logdepthbuf_pars_vertex>
    const float U = ${M.toFixed(8)};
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
      float heat = exp(-pow(t / 1.35, 1.35)); // остывание огня: как у БПЛА, чуть дольше
      float R = capAt(t), top = topAt(t), cy = max(top - R * 0.92, R * 0.42);
      vec3 fc = vec3(uDir.x * fwdAt(t) * 0.8, cy * 0.8, uDir.y * fwdAt(t) * 0.8) + driftAt(cy, t);
      float amp = ampAt(), fade = fadeAt(t) * uFade;
      float thick = 0.66 * mix(1.0, 0.34, smoothstep(2.5, 11.0, t)) * mix(1.0, 0.30, smoothstep(10.0, 28.0, t)) * mix(1.0, 0.5, smoothstep(34.0, 80.0, t)) * fade; // поглощение, 1/м
      float soft = mix(0.8, 7.0, smoothstep(3.0, 30.0, t));
      vec3 acc = vec3(0.0);
      float T = 1.0, s = s0, base = (uBound.y * 2.0) / uSteps;
      s += jit * base * 0.7;
      for (int i = 0; i < 140; i++) {
        if (s >= s1 || T < 0.012) break;
        vec3 p = ro + rd * s;
        float mat; vec3 q;
        float d0 = shell(p, mat, q);
        if (d0 > amp * 1.25 + 0.6) { s += max(d0 - amp * 1.1, base * 0.55); continue; }
        // «цветная капуста»: крупные клубы, на них средние и мелкие
        vec4 n1 = puff(q, 0.0165, vec3(0.0));
        vec4 n2 = puff(q, 0.041, vec3(n1.a * 0.05 + 0.37));
        float carve = (0.52 - n1.r) * 2.1 + (0.5 - n2.g) * 0.95;
        carve = max(carve, -0.75); // без одиноких шипов над облаком
        float am = amp * mix(1.0, 0.62, mat);
        float d = d0 + carve * am;
        float st = base * 0.5;
        if (d < 1.7) {
          vec4 n3 = puff(q, 0.106, n2.a * 0.08 + vec3(0.0, -0.003 * t, 0.0));
          float fine = (0.5 - n3.b) * 0.42 + (0.5 - n3.a) * 0.22;
          d += fine * am * mix(0.75, 1.0, smoothstep(0.3, 3.0, t));
          float dens = sat(-d / soft);
          if (dens > 0.003) {
            // самозатенение: пять проб к Солнцу
            float tau = 0.0, ls = 1.1;
            vec3 lp = p;
            if (day > 0.01) for (int k = 0; k < 5; k++) { lp += uSunDir * ls; tau += coarse(lp) * ls; ls *= 1.75; }
            tau *= thick * 1.35;
            float ex = thick * dens * mix(1.0, 0.50 * (1.0 - 0.55 * smoothstep(4.0, 45.0, t)), mat); // грунт в ножке не тает в стекло
            // многократное рассеяние: глубокие слои светлеют, а не чернеют
            float sun = exp(-tau) * 0.95 + exp(-tau * 0.28) * 0.20 + exp(-tau * 0.07) * 0.03;
            float crease = sat(0.5 - d * 0.11 + (n1.r - 0.5) * 0.9 + (n2.g - 0.5) * 0.7 + (n3.b - 0.5) * 0.45); // 1 — гребень клуба, 0 — щель
            float open = sat(1.15 + d0 / (R * 0.8 + 2.0));
            float ao = mix(0.12, 1.0, pow(sat(carve * -0.42 + 0.42 + fine * -0.5), 1.2)) * mix(0.55, 1.0, open);
            vec3 soot = mix(vec3(0.022, 0.018, 0.015), vec3(0.105, 0.086, 0.068), smoothstep(2.0, 20.0, t) * 0.75 + 0.25 * n2.a); // в дыму много грунта
            vec3 soil = mix(vec3(0.145, 0.107, 0.072), vec3(0.265, 0.21, 0.15), n2.a);
            vec3 alb = mix(soot, soil, mat);
            float up = sat(0.5 + 0.5 * (p.y - cy * 0.7) / max(R, 1.0));
            vec3 L = sunC * sun * ph * 2.1 * mix(0.55, 1.0, ao) + skyC * ao * mix(0.45, 1.05, up) + bounce * ao * (1.0 - up);
            // огонь: самый яркий в глубине и в щелях, гребни уже закоптились
            float fuel = sat(1.0 - mat * 1.15) * smoothstep(-1.0, 4.0, p.y + 2.0 * n1.a);
            float inner = sat(-d / (R * 0.42)), tongue = n2.a * 0.6 + n1.a * 0.6;
            float young = 1.0 - smoothstep(0.10, 0.75, t);
            float x = heat * (1.18 + 0.42 * young) * mix(0.06 + 1.42 * tongue * (0.4 + 0.8 * inner) + 0.48 * (0.5 - n2.g) + 0.28 * (0.5 - n1.r), 1.0, young * 0.72);
            x -= (1.0 - young) * (0.10 + 0.22 * smoothstep(0.5, 2.0, t)) * smoothstep(0.36, 0.8, n1.r * 0.2 + n2.a * 0.45 + n3.a * 0.35);
            x *= mix(1.0, fuel, smoothstep(0.05, 0.3, t));
            x *= mix(0.42, 1.0, smoothstep(0.0, 0.75, p.y / max(top, 1.0) + 0.25 * inner) * smoothstep(1.0, 3.5, t) + 1.0 - smoothstep(1.0, 3.5, t)); // дольше всего горит верхний клуб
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
    const float U = ${M.toFixed(8)};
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
      float t = uAge, r = length(vG.xz), rf = length(vG.xz - uDir * fwdAt(t) * 0.7);
      if (r > uSize) discard;
      float rim = 1.0 - smoothstep(0.72, 1.0, r / uSize);
      float day = smoothstep(-0.1, 0.25, uSunDir.y);
      float sh = 0.0;
      if (uSunDir.y > 0.04 && t > 0.05 && t < ${CFG.shadowSec.toFixed(1)}) {
        float tau = 0.0, top = topAt(t) + 12.0, jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        vec3 g = vG, st = uSunDir * min(max(top - g.y, 1.0) / uSunDir.y, 300.0) / 26.0;
        for (int i = 0; i < 26; i++) tau += coarse(g + st * (float(i) + jit));
        sh = (1.0 - exp(-tau * length(st) * 0.22 * mix(1.0, 0.18, smoothstep(8.0, 50.0, t)))) * 0.62 * day * fadeAt(t);
      }
      // отсвет: спадает с расстоянием, дрожит вместе с огнём
      float fire = exp(-pow(t / 0.80, 1.25)) * smoothstep(0.0, 0.02, t) * (0.9 + 0.1 * sin(t * 41.0 + uSeed * 9.0));
      float hgt = 22.0 + 30.0 * sat(t * 0.5);
      float lum = 620.0 * hgt / pow(rf * rf + hgt * hgt, 1.12);
      vec3 glow = mix(vec3(1.0, 0.40, 0.09), vec3(1.0, 0.72, 0.36), exp(-t / 0.16)) * lum * fire * mix(0.95, 0.52, day);
      glow = 1.0 - exp(-glow);
      sh *= 1.0 - 0.8 * sat(fire * 1.5);
      // ударная волна: кольцо поднятой пыли бежит по земле быстрее облака
      float rw = 400.0 * (1.0 - exp(-t / 1.0)) + 25.0 * t;
      float grain = texture(uVol, vec3(vG.xz * 0.011, uSeed * 7.0)).g;
      float front = exp(-pow((r - rw) / (9.0 + 14.0 * t), 2.0));
      float trail = smoothstep(rw * 0.35, rw * 0.95, r) * step(r, rw) * 0.35;
      float du = (front + trail) * smoothstep(20.0, 60.0, r) * (1.0 - smoothstep(0.7, 3.2, t)) * (0.45 + 1.1 * grain);
      du = sat(du * 0.7);
      vec3 dustC = mix(vec3(0.02, 0.02, 0.022), vec3(0.60, 0.52, 0.40), day);
      gl_FragColor = vec4(dustC * du * rim * uFade + glow * rim * uFade * (1.0 - du), (du + sh * (1.0 - du)) * rim * uFade);
      if (max(max(gl_FragColor.r, gl_FragColor.g), gl_FragColor.a) < 0.004) discard;
    }`;

  // Комья грунта и ударная волна
  const BIT_VERT = `
    attribute vec3 iVel;
    attribute vec4 iA; // рождение, жизнь, тип, случайное
    attribute vec2 iB; // радиус, торможение
    uniform float uAge;
    uniform vec2 uDir;
    uniform float uFling;
    varying vec2 vUv;
    varying vec4 vI;
    varying float vH;
    #include <common>
    #include <logdepthbuf_pars_vertex>
    const float U = ${M.toFixed(8)};
    // ком внутри огненного клуба не рисуется чёрной точкой поверх огня
    bool inFire(vec3 p) {
      if (uAge > 3.5) return false;
      float R = 19.0 + 9.0 * (sqrt(uAge + 0.5) - 0.7071), top = 36.0 * (1.0 - exp(-uAge / 0.12)) + 52.0 * (sqrt(uAge + 0.4) - 0.6325);
      vec3 c = vec3(uDir.x, 0.0, uDir.y) * uFling * 14.0 * (1.0 - exp(-uAge / 0.55)) + vec3(0.0, max(top - R, 5.0), 0.0);
      float h = clamp(dot(p, c) / dot(c, c), 0.0, 1.0);
      return length(p - c * h) < R * 1.25;
    }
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
      p.y += 1.0 - 9.81 * tau * (age - tau * k);
      v.y -= 9.81 * tau * k;
      if (p.y < 0.0 || inFire(p)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      vec4 mv = modelViewMatrix * vec4(p * U, 1.0);
      vec2 dv = (mat3(viewMatrix) * v).xy;
      float sp = length(dv);
      vec2 dir = sp > 0.01 ? dv / sp : vec2(0.0, 1.0);
      float r = iB.x;
      float len = r * (1.0 + 0.012 * sp); // смаз за время кадра
      mv.xy += (dir * position.x * len + vec2(-dir.y, dir.x) * position.y * r) * U;
      gl_Position = projectionMatrix * mv;
      #include <logdepthbuf_vertex>
    }`;
  const BIT_FRAG = `
    precision highp sampler3D;
    uniform vec3 uSunDir;
    uniform float uFade, uAge;
    uniform sampler3D uVol;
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
      float ang = atan(vUv.y, vUv.x), a = 1.0 - smoothstep(0.62, 0.86, d + 0.16 * sin(ang * 3.0 + vI.z * 40.0) + 0.09 * sin(ang * 7.0 + vI.z * 90.0));
      vec3 c = mix(vec3(0.075, 0.062, 0.05), vec3(0.27, 0.215, 0.16), vI.z * 0.6 + 0.4 * (vUv.y * 0.5 + 0.5)) * mix(0.05, 1.0, day);
      a *= (1.0 - smoothstep(0.85, 1.0, vI.x)) * uFade;
      gl_FragColor = vec4(c * a, a);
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
      float d = length(vUv), seed = vInfo.x, ang = atan(vUv.y, vUv.x);
      vec3 q = vec3(vUv * 0.33, seed * 3.7);
      vec4 n = texture(uVol, q), n2 = texture(uVol, q * 2.7 + 0.2);
      vec2 cs = vec2(cos(ang), sin(ang));
      float rays = texture(uVol, vec3(cs * 0.30 + seed, d * 0.10)).a;
      float dd = d + (n.a - 0.5) * 0.9 + (n2.a - 0.5) * 0.5 - (rays - 0.5) * 0.4 * smoothstep(0.25, 0.7, d);
      float a = smoothstep(0.86, 0.22, dd) * (1.0 - smoothstep(0.6, 0.98, d)) * 0.93 * vInfo.y;
      if (a < 0.01) discard;
      vec3 col = mix(vec3(0.030, 0.027, 0.025), vec3(0.23, 0.18, 0.125), smoothstep(0.2, 0.75, dd + (n2.r - 0.5) * 0.35));
      vec2 cp = vec2(vUv.x * ${CFG.scarStretch.toFixed(2)} + 0.45, vUv.y); // круглая воронка ~9 м в точке удара, позади середины следа
      float cd = length(cp);
      float pit = 1.0 - smoothstep(0.12, 0.17, cd + (n2.a - 0.5) * 0.06);
      float lip = smoothstep(0.13, 0.18, cd) * (1.0 - smoothstep(0.19, 0.30, cd));
      col = mix(col, vec3(0.018), pit) + lip * vec3(0.10, 0.078, 0.052) * (0.6 + 0.8 * n2.r);
      col *= mix(0.10, 1.0, smoothstep(-0.1, 0.25, uSunDir.y));
      gl_FragColor = vec4(col, a);
    }`;
  const SCAR_VERT = `
    attribute vec3 sPos;
    attribute vec4 sA; // радиус, случайное, рождение, занят
    attribute vec4 sSlope; // уклон, направление полёта
    uniform float uClock;
    varying vec2 vUv, vInfo;
    #include <common>
    #include <logdepthbuf_pars_vertex>
    const float U = ${M.toFixed(8)};
    void main() {
      if (sA.w < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      vUv = position.xy;
      vInfo = vec2(sA.y, smoothstep(0.05, 0.4, uClock - sA.z));
      vec2 l = position.xy * sA.x * vec2(${CFG.scarStretch.toFixed(2)}, 1.0) + vec2(sA.x * 0.45, 0.0);
      vec2 xz = (sSlope.zw * l.x + vec2(-sSlope.w, sSlope.z) * l.y) * U;
      gl_Position = projectionMatrix * viewMatrix * vec4(sPos + vec3(xz.x, dot(sSlope.xy, xz), xz.y), 1.0);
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

  const fit = (src, M) => src.replace(/const float U = [\d.]+;/, `const float U = ${M.toFixed(9)};`);

  class BallisticExplosion {
    constructor(scene, sunDirUniform, volume = null, scale = 1) { // scale: «Гадр» 1, «Шахаб-3» 1,12 // volume — готовый шум взрыва БПЛА, чтобы не считать его дважды
      const T = window.THREE;
      const M = this.M = scale / 4000; // метр эффекта в единицах сцены
      this.scale = scale;
      this.quake = { t: 0, dur: 0, amp: 0 };
      this.vol = volume || { value: makeVolume() };
      this.sun = sunDirUniform;
      this.clock = 0;
      this.alive = 0;
      this.next = 0;
      this.group = new T.Group();
      // сетка земли: у точки удара клетки мельче, к краям крупнее
      const G = CFG.groundCells, gp = [], gi = [];
      const at = (i) => { const k = (i / G) * 2 - 1; return Math.sign(k) * Math.pow(Math.abs(k), 1.5) * CFG.groundM; };
      for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) {
        gp.push(at(i), at(j), 0);
        if (i < G && j < G) { const a = j * (G + 1) + i, b = a + G + 1; gi.push(a, b, a + 1, b, b + 1, a + 1); }
      }
      this.groundPos = new T.Float32BufferAttribute(gp, 3);
      this.group.renderOrder = 31; // после моделей установок, как и дым «Града»
      scene.add(this.group);
      const quad = new T.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0], 3);
      const blend = { transparent: true, depthWrite: false, depthTest: true, side: T.DoubleSide, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor };
      const flat = new T.BufferGeometry();
      flat.setAttribute('position', quad);
      const N = CFG.clods + 1;
      this.slots = [];
      for (let k = 0; k < CFG.pool; k++) {
        const u = {
          uVol: this.vol, uSunDir: sunDirUniform, uAge: { value: 0 }, uSeed: { value: 0 }, uWind: { value: new T.Vector3() }, uSlope: { value: new T.Vector2() }, uDir: { value: new T.Vector2(1, 0) }, uFling: { value: 1 },
          uBound: { value: new T.Vector3() }, uDrift: { value: new T.Vector3() }, uFade: { value: 1 }, uSteps: { value: 64 }, uSize: { value: CFG.glowRadiusM },
          uPull: { value: 1 }, uOcc: { value: 0 }, uLow: { value: null }, uLowR: { value: new T.Vector4() }
        };
        const mk = (geo, vs, fs, order) => {
          const m = new T.Mesh(geo, new T.ShaderMaterial(Object.assign({ uniforms: u, vertexShader: fit(vs, M), fragmentShader: fs }, blend)));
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
      for (const [name, size] of [['sPos', 3], ['sA', 4], ['sSlope', 4]]) {
        this.scar[name] = new T.InstancedBufferAttribute(new Float32Array(CFG.scars * size), size);
        sg.setAttribute(name, this.scar[name]);
      }
      sg.instanceCount = CFG.scars;
      this.uClock = { value: 0 };
      this.scarMesh = new T.Mesh(sg, new T.ShaderMaterial({
        uniforms: { uClock: this.uClock, uVol: this.vol, uSunDir: sunDirUniform }, vertexShader: fit(SCAR_VERT, M), fragmentShader: SCAR_FRAG,
        transparent: true, depthWrite: false, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
      }));
      this.scarMesh.frustumCulled = false;
      this.scarMesh.renderOrder = 6;
      this.scarMesh.visible = false;
      scene.add(this.scarMesh);
      this.scarNext = 0;
    }

    // x, y, z — точка удара; dirX, dirZ — куда летела ракета; slopeX, slopeZ — уклон земли; heightAt(x, z) — высота рельефа
    spawn(x, y, z, dirX = 0, dirZ = 0, slopeX = 0, slopeZ = 0, heightAt = null) {
      const M = this.M;
      const R = Math.random, s = this.slots[this.next];
      this.next = (this.next + 1) % CFG.pool;
      if (!s.on) this.alive++;
      s.on = true;
      s.born = this.clock;
      s.shook = false;
      s.pos.set(x, y, z);
      s.u.uSeed.value = R();
      s.u.uSlope.value.set(slopeX, slopeZ);
      s.heightAt = heightAt;
      s.losAt = -1; // видимость проверяется в первом же кадре
      const land = s.ground.geometry.attributes.aH, gp = this.groundPos, h0 = heightAt ? heightAt(x, z) : 0;
      for (let j = 0; j < land.count; j++) {
        const px = gp.getX(j), pz = gp.getY(j);
        land.setX(j, heightAt ? (heightAt(x + px * M, z + pz * M) - h0) / M : slopeX * px + slopeZ * pz);
      }
      land.needsUpdate = true;
      const az0 = Math.atan2(dirZ, dirX) + (R() + R() - 1) * 2.4; // чаще вперёд по полёту, но может завалиться в любую сторону
      const fx = Math.cos(az0), fz = Math.sin(az0);
      s.u.uFling.value = 0.25 + 0.75 * R();
      s.u.uDir.value.set(fx, fz);
      const A = s.attr;
      let i = 0;
      const put = (vx, vy, vz, born, life, type, r, tau) => {
        A.iVel.setXYZ(i, vx, vy, vz); A.iA.setXYZW(i, born, life, type, R()); A.iB.setXY(i, r, tau); i++;
      };
      for (let j = 0; j < CFG.clods; j++) {
        const az = R() * 6.283, el = 0.25 + 1.15 * Math.sqrt(R()), v = 28 + 95 * R() * R() + 18 * R();
        put(Math.cos(az) * Math.cos(el) * v + fx * 14, Math.sin(el) * v, Math.sin(az) * Math.cos(el) * v + fz * 14, 0.03 + 0.05 * R(), 5 + 8 * R(), 0, 0.16 + 0.75 * R() * R() * R(), 1.4 + 2.8 * R());
      }
      put(0, 0, 0, 0.012, CFG.waveSec, 4, 1, 1);
      for (const n in A) A[n].needsUpdate = true;
      for (const m of [s.ground, s.smoke, s.bits]) { m.position.set(x, y, z); m.updateMatrixWorld(); m.visible = true; }
      const k = this.scarNext;
      this.scarNext = (k + 1) % CFG.scars;
      this.scar.sPos.setXYZ(k, x, y, z);
      this.scar.sA.setXYZW(k, CFG.scarRadiusM[0] + (CFG.scarRadiusM[1] - CFG.scarRadiusM[0]) * R(), R(), this.clock, 1);
      this.scar.sSlope.setXYZW(k, slopeX, slopeZ, fx, fz);
      for (const n in this.scar) this.scar[n].needsUpdate = true;
      this.scarMesh.visible = true;
      return s;
    }

    // толчок камеры: вызывается после того, как камера поставлена на этот кадр
    shake(camera, simDt) {
      const q = this.quake;
      if (simDt <= 0 || q.t >= q.dur) return;
      q.t += simDt;
      const u = Math.min(1, q.t / q.dur), a = CFG.shakeRad * q.amp * (1 - u) * (1 - u);
      camera.rotateX(a * Math.sin(q.t * 120));
      camera.rotateY(a * 0.7 * Math.sin(q.t * 90 + 1.3));
      camera.updateMatrixWorld();
    }

    update(simDt, camera, windMs) {
      if (!this.alive) return;
      const M = this.M;
      if (simDt > 0) this.clock += simDt;
      this.uClock.value = this.clock;
      for (const s of this.slots) {
        if (!s.on) continue;
        const t = this.clock - s.born, u = s.u;
        if (t >= CFG.lifeSec) { s.on = false; s.ground.visible = s.smoke.visible = s.bits.visible = false; this.alive--; continue; }
        u.uAge.value = t;
        u.uWind.value.set(windMs / this.scale, 0, windMs / this.scale * 0.25);
        // охват: те же законы роста, что в SHAPE, с запасом на рваный край
        const top = 36 * (1 - Math.exp(-t / 0.12)) + 52 * (Math.sqrt(t + 0.4) - 0.6325);
        const cap = 19 * (1 - Math.exp(-t / 0.07)) + 9 * (Math.sqrt(t + 0.5) - 0.7071);
        const fwd = u.uFling.value * (14 * (1 - Math.exp(-t / 0.55)) + 6 * (1 - Math.exp(-t / 5)));
        const reach = t * 0.30 * windMs / this.scale * 1.03, dust = 82 * (1 - Math.exp(-t / 0.7)) + 1.1 * t + 14;
        const H = Math.max(top, 56) + 22, W = Math.max(dust, cap * 1.5 + 16 + fwd * 0.5, 40);
        u.uBound.value.set(H * 0.45, Math.hypot(H * 0.55, W + reach * 0.5), 0);
        u.uDrift.value.set(reach * 0.5 + u.uDir.value.x * fwd * 0.5, 0, reach * 0.125 + u.uDir.value.y * fwd * 0.5);
        const D = camera.position.distanceTo(s.pos) / M;
        u.uSteps.value = D > 14000 ? 26 : D > 6000 ? 40 : D > 2500 ? 56 : 96;
        if (!s.shook && t * CFG.soundMs >= D * this.scale) { // волна долетела до камеры
          s.shook = true;
          const m = D * this.scale;
          if (m < CFG.shakeMaxM && simDt > 0) { this.quake.t = 0; this.quake.dur = 0.9; this.quake.amp = Math.min(1, CFG.shakeRefM / Math.max(m, 1)); }
        } // издалека облако мало на экране, хватает редких проб
        u.uSize.value = t < 3.4 ? CFG.groundM : Math.max(CFG.glowRadiusM, 90 + 1.6 * top);
        s.smoke.renderOrder = 23.6 - D * 1e-7; // дальние раньше ближних
        s.ground.visible = t < CFG.shadowSec;
        // Грубые плитки карты местами выступают над настоящим рельефом и резали дым и тень ровными полосами.
        // Поэтому проверка глубины включается, только когда облако и правда закрыто горой.
        if (this.clock >= s.losAt || camera.position.distanceToSquared(s.losCam) > 25 * M * M) {
          s.losAt = this.clock + 0.3;
          s.losCam.copy(camera.position);
          s.hid = s.smoke.material.depthTest = s.ground.material.depthTest = this._hidden(s, camera.position, top);
        }
        s.bits.visible = t < CFG.clodSec;
      }
    }

    // есть ли между камерой и серединой облака рельеф выше луча больше чем на 8 м
    _hidden(s, cam, top) {
      const M = this.M;
      if (!s.heightAt) return true;
      const tx = s.pos.x, ty = s.pos.y + top * 0.45 * M, tz = s.pos.z;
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
      this.quake.t = this.quake.dur = this.quake.amp = 0;
      this.scar.sA.array.fill(0);
      this.scar.sA.needsUpdate = true;
      this.scarMesh.visible = false;
    }
  }
  BallisticExplosion.CONFIG = CFG;
  window.BallisticExplosion = BallisticExplosion;
})();
