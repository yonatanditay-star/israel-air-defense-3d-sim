/*
 * «Облака 2»: объёмные кучевые облака. Карта облаков (где стоят, высота куполов, возраст) рисуется один раз,
 * дальше луч идёт по ней крупными шагами, а у самой поверхности добавляет клубы разных размеров. Слой на высоте 3,0–6,5 км повторяет кривизну Земли.
 * Плотность считается только от координат карты и накопленного времени симуляции, поэтому облака стоят в мире,
 * а на паузе замирают. Геометрия — один треугольник на весь кадр: ни квадратов, ни отсечения по краям экрана.
 */
(function () {
  const BASE = 0.75, TOP = 1.625; // единицы мира: 1 ед. = 4 км. Низ выше самых высоких гор карты
  const SCALE = 0.55; // доля разрешения кадра, в которой считаются облака

  // Объёмный повторяющийся шум 128³: R — плавный Перлин, G, B, A — скруглённые клубы, 4, 8 и 16 на сторону.
  // Считает видеокарта один раз, при первом включении слоя: срезы выкладываются на лист и читаются обратно
  const SHAPE = 128;
  function fillShape(renderer, data) {
    const target = new THREE.WebGLRenderTarget(SHAPE * 16, SHAPE * 8, { depthBuffer: false, stencilBuffer: false });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const mat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `
        precision highp float;
        precision highp int;
        uint hash(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }
        vec3 rnd3(ivec3 c, int n) {
          c = ((c % n) + n) % n;
          uint h = hash(uint(c.x) + hash(uint(c.y) + hash(uint(c.z) + uint(n) * 977U)));
          uint k = hash(h + 1U), l = hash(k + 1U);
          return vec3(h >> 8, k >> 8, l >> 8) / 16777216.0;
        }
        float billow(vec3 u, int n) { // 1 на макушке клуба, острая складка на стыке
          vec3 x = u * float(n); ivec3 i = ivec3(floor(x)); vec3 f = fract(x); float m = 9.0;
          for (int c = -1; c < 2; c++) for (int b = -1; b < 2; b++) for (int a = -1; a < 2; a++) {
            ivec3 o = ivec3(a, b, c);
            vec3 d = vec3(o) + rnd3(i + o, n) - f;
            m = min(m, dot(d, d));
          }
          return clamp(1.0 - m * 1.15, 0.0, 1.0);
        }
        float smoothNoise(vec3 u, int n) {
          vec3 x = u * float(n); ivec3 i = ivec3(floor(x)); vec3 f = fract(x);
          f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
          float r[8];
          for (int k = 0; k < 8; k++) r[k] = rnd3(i + ivec3(k & 1, (k >> 1) & 1, k >> 2), n).x;
          return mix(mix(mix(r[0], r[1], f.x), mix(r[2], r[3], f.x), f.y), mix(mix(r[4], r[5], f.x), mix(r[6], r[7], f.x), f.y), f.z);
        }
        void main() {
          ivec2 px = ivec2(gl_FragCoord.xy);
          vec3 u = vec3(px.x % ${SHAPE}, px.y % ${SHAPE}, (px.y / ${SHAPE}) * 16 + px.x / ${SHAPE}) / ${SHAPE}.0;
          float p = smoothNoise(u, 4) * 0.55 + smoothNoise(u, 8) * 0.3 + smoothNoise(u, 16) * 0.15;
          gl_FragColor = vec4(clamp((p - 0.2) / 0.6, 0.0, 1.0), billow(u, 4), billow(u, 8), billow(u, 16));
        }`
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(mesh);
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    renderer.render(scene, new THREE.Camera());
    const row = SHAPE * 16 * 4, sheet = new Uint8Array(row * SHAPE * 8);
    renderer.readRenderTargetPixels(target, 0, 0, SHAPE * 16, SHAPE * 8, sheet);
    renderer.setRenderTarget(prev);
    for (let z = 0; z < SHAPE; z++) {
      const x0 = (z % 16) * SHAPE * 4, y0 = (z >> 4) * SHAPE;
      for (let y = 0; y < SHAPE; y++) {
        const from = (y0 + y) * row + x0;
        data.set(sheet.subarray(from, from + SHAPE * 4), (z * SHAPE + y) * SHAPE * 4);
      }
    }
    target.dispose();
    mat.dispose();
    geo.dispose();
  }

  // Карта облаков: повторяющийся квадрат 384 × 384 км. Каждое облако — куча куполов на общем плоском основании.
  // R — «сила» формы (положительна внутри), G — высота купола, B — расстояние до ближайшего облака, A — возраст.
  // Рисуется видеокартой один раз и заново только при смене облачности
  const MAP = 96, MAP_RES = 2048;
  function makeBake(uniforms) {
    const target = new THREE.WebGLRenderTarget(MAP_RES, MAP_RES, { depthBuffer: false, stencilBuffer: false, type: THREE.HalfFloatType, format: THREE.RGBAFormat });
    const tex = target.texture;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    uniforms.uMap.value = tex;
    const uni = { uCover: { value: -1 } };
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const mat = new THREE.ShaderMaterial({
      uniforms: uni,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      vertexShader: `
        varying vec2 vXz;
        void main() { vXz = (position.xy * 0.5 + 0.5) * ${MAP.toFixed(1)}; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `
        precision highp float;
        precision highp int;
        varying vec2 vXz;
        uniform float uCover;
        const float L = ${MAP.toFixed(1)};
        uint hash(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }
        uint seed;
        float rnd() { seed = hash(seed + 0x9e3779b9U); return float(seed >> 8) / 16777216.0; }
        void setSeed(ivec2 c, ivec2 n, int k) { c = ((c % n) + n) % n; seed = hash(uint(c.x) + hash(uint(c.y) + hash(uint(k)))); }
        float latt(vec2 x, ivec2 n, int k) { // повторяющийся плавный шум, n ячеек на карту
          x *= vec2(n) / L;
          ivec2 i = ivec2(floor(x)); vec2 f = fract(x); f = f * f * (3.0 - 2.0 * f);
          setSeed(i, n, k); float a = rnd(); setSeed(i + ivec2(1, 0), n, k); float b = rnd();
          setSeed(i + ivec2(0, 1), n, k); float c = rnd(); setSeed(i + ivec2(1, 1), n, k); float d = rnd();
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        float F = -0.35, H = 0.25, E = -0.65, Age = 0.5;
        void dome(vec2 d, float r, float h, float age) {
          float q = dot(d, d) / (r * r);
          float f = q < 1.0 ? h * (1.0 - q) * 0.5 : max(clamp(h / r, 0.5, 1.0) * (r - length(d)), -0.35); // снаружи — просто расстояние
          E = max(E, r - length(d));
          float k = 0.035, m = clamp(0.5 + 0.5 * (f - F) / k, 0.0, 1.0);
          F = mix(F, f, m) + k * m * (1.0 - m) * 0.5;
          H = mix(H, h, m); Age = mix(Age, age, m);
        }
        // n — ячеек на карту, cnt — куполов в облаке, size — размер, tall — высота
        void layer(int n, int near, int k, int cnt, float size, float tall, float prob) {
          float cs = L / float(n);
          ivec2 c0 = ivec2(floor(vXz / cs));
          for (int j = -near; j <= near; j++) for (int i = -near; i <= near; i++) {
            ivec2 c = c0 + ivec2(i, j);
            setSeed(c, ivec2(n), k);
            vec2 o = (vec2(c) + vec2(rnd(), rnd())) * cs;
            // скопления и просветы в сотни километров, внутри них гряды вдоль ветра
            float field = 0.55 * latt(o, ivec2(3, 4), 90) + 0.45 * latt(o + 7.0, ivec2(8, 7), 91);
            float rows = latt(o + vec2(o.y * 0.0, sin(o.x * 6.28318 * 3.0 / L) * 1.5), ivec2(7, 26), 92);
            float meso = field * 0.62 + rows * 0.38;
            setSeed(c, ivec2(n), k + 50);
            float chance = rnd();
            float want = prob * smoothstep(0.36, 0.64, meso + (uCover - 0.8) * (uCover < 0.8 ? 0.33 : 0.8));
            if (chance > want) continue;
            float s = size * mix(0.40, 1.15, rnd()) * mix(0.75, 1.1, smoothstep(0.0, 0.5, want - chance));
            float age = rnd();
            float ht = tall * mix(0.35, 1.0, rnd() * rnd()) * s / size;
            float ang = rnd() * 3.14159, el = mix(0.45, 1.0, rnd());
            vec2 ax = vec2(cos(ang), sin(ang));
            vec2 d0 = vXz - o;
            if (dot(d0, d0) > 4.0 * s * s + 1.0) { E = max(E, 1.45 * s - length(d0)); continue; }
            for (int b = 0; b < cnt; b++) {
              float a = rnd() * 6.28318, rr = sqrt(float(b) / float(cnt)) * mix(0.75, 1.1, rnd());
              vec2 u = vec2(cos(a), sin(a) * el) * rr * s;
              u = vec2(u.x * ax.x - u.y * ax.y, u.x * ax.y + u.y * ax.x);
              float r = s * mix(0.24, 0.44, rnd()) * (1.0 - 0.35 * rr);
              float h = ht * mix(1.0, 0.28, rr) * mix(0.6, 1.0, rnd());
              dome(d0 - u, r, clamp(min(h, r * 1.7), 0.05, 0.66), age);
            }
          }
        }
        void main() {
          layer(36, 1, 1, 20, 1.05, 0.74, 0.95);
          layer(80, 2, 2, 10, 0.42, 0.38, 0.85);
          layer(170, 2, 3, 5, 0.17, 0.14, 0.70);
          gl_FragColor = vec4(F + 0.35, H, -E, Age);
        }`
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(mesh);
    const camera = new THREE.Camera();
    return {
      target,
      run(renderer, cover) {
        if (uni.uCover.value === cover) return;
        uni.uCover.value = cover;
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
      }
    };
  }

  class Clouds2 {
    constructor(scene, hazeU, hazeGLSL) {
      this.uniforms = {
        uShape: { value: null },
        uHazeSunDir: hazeU.uHazeSunDir,
        uCity: hazeU.uTodCity,
        uCloudTime: { value: 0 },
        uCover: { value: 0.55 },
        uMap: { value: null },
        uPix: { value: 0.002 }
      };
      this.bake = makeBake(this.uniforms);
      const shape = new THREE.DataTexture3D(new Uint8Array(SHAPE * SHAPE * SHAPE * 4), SHAPE, SHAPE, SHAPE);
      shape.format = THREE.RGBAFormat;
      shape.type = THREE.UnsignedByteType;
      shape.wrapS = shape.wrapT = shape.wrapR = THREE.RepeatWrapping;
      shape.minFilter = THREE.LinearMipmapLinearFilter;
      shape.magFilter = THREE.LinearFilter;
      shape.generateMipmaps = true;
      shape.unpackAlignment = 1;
      this.shape = shape;
      this.uniforms.uShape.value = shape;
      this.ready = false;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
      const mat = new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        depthWrite: true,
        depthTest: true,
        depthFunc: THREE.AlwaysDepth,
        blending: THREE.NoBlending,
        side: THREE.DoubleSide,
        extensions: { fragDepth: true },
        vertexShader: `
          varying vec3 vRd;
          void main() {
            vec3 dir = vec3((position.x + projectionMatrix[2][0]) / projectionMatrix[0][0], (position.y + projectionMatrix[2][1]) / projectionMatrix[1][1], -1.0);
            vRd = (vec4(dir, 0.0) * viewMatrix).xyz;
            gl_Position = vec4(position.xy, 0.0, 1.0);
          }`,
        fragmentShader: `
          precision highp float;
          precision highp sampler3D;
          uniform sampler3D uShape;
          uniform float uCity;
          uniform vec3 uHazeSunDir;
          uniform float uCloudTime, uCover;
          uniform sampler2D uMap;
          uniform float uPix;
          #ifdef USE_LOGDEPTHBUF_EXT
            uniform float logDepthBufFC;
          #endif
          varying vec3 vRd;
          ${hazeGLSL}
          const float BASE = ${BASE.toFixed(3)}, TOP = ${TOP.toFixed(3)}, R = 1592.75, MAP = ${MAP.toFixed(1)};

          vec4 cell; // карта в последней точке
          // Грубая форма: примерное расстояние до поверхности облака, внутри > 0; y — высота над основанием
          float shape(vec3 q, float lod) {
            cell = textureLod(uMap, q.xz / MAP, lod);
            float h = max(cell.g, 0.04), v = q.y - 0.16 * h; // бока чуть шире основания
            return cell.r - 0.35 - (v < h ? v * v / (2.0 * h) : v - 0.5 * h);
          }
          float valley; // то же для крупных куполов
          float crease; // 0 в складке между клубами, 1 на макушке клуба
          // Настоящая поверхность: до девяти размеров клубов на грубой форме. px — размер точки экрана в мире
          float surface(vec3 q, float s, float px, float fine) {
            float amp = min(1.0, cell.g * 3.2), old = smoothstep(0.55, 1.0, cell.a) * (1.0 - smoothstep(0.12, 0.30, cell.g)); // старое облако тает: рвётся на клочья
            float low = 1.0 - smoothstep(0.0, 0.40, q.y / max(cell.g, 0.05)); // у основания край рваный, а не клубящийся
            vec3 u = q - vec3(0.0, uCloudTime * 0.0006, 0.0);
            vec4 a = textureLod(uShape, u * 0.43 + 0.21, max(log2(px * 55.0), 0.0));
            u.xz += (a.r - 0.5) * 0.12;
            vec4 b = textureLod(uShape, u * 1.13, max(log2(px * 145.0), 0.0));
            float m = 0.0, n = (b.g - 0.62) * 0.20 + (b.b - 0.62) * 0.10 + (b.a - 0.62) * 0.055 + (a.g - 0.6) * 0.16;
            valley = a.g * 0.45 + b.g * 0.55;
            crease = b.g * 0.35 + b.b * 0.35 + b.a * 0.30;
            float flatBase = q.y - min(0.085, 0.30 * cell.g) * (0.12 + 1.15 * a.b * a.r);
            n *= amp * (1.0 + 0.5 * old);
            if (n > 0.0) n *= smoothstep(-0.10, 0.0, s) / (1.0 + 9.0 * n); // оторванные клочья над куполом не висят
            else n /= 1.0 - 4.5 * n; // глубокая складка не отрезает макушку от облака
            s += n - 0.02 * old;
            // мелкие клубы читаем только у самой поверхности: дальше они ничего не решают
            if (fine > 0.0 && min(s, flatBase) > -0.05 - 0.05 * old) {
              vec3 v = vec3(u.x * 0.8 - u.z * 0.6, u.y, u.x * 0.6 + u.z * 0.8);
              vec4 c = textureLod(uShape, v * 5.3, max(log2(px * 680.0), 0.0));
              m = (c.g * 0.040 + c.b * 0.022 + c.a * 0.012 - 0.046) * mix(1.0, 0.7, low);
              crease = crease * 0.7 + (c.g * 0.5 + c.b * 0.3 + c.a * 0.2) * 0.3;
              if (px < 0.008 && fine > 1.0) {
                vec4 e = textureLod(uShape, v.zxy * 27.0, max(log2(px * 3450.0), 0.0));
                float near = 1.0 - px * 125.0;
                m += (e.g * 0.009 + e.b * 0.006 - 0.009) * near;
                crease = mix(crease, crease * 0.65 + (e.g * 0.6 + e.b * 0.4) * 0.35, near);
              }
            }
            else if (fine > 0.0) s += 0.034; // насколько мелкие клубы могли бы выдвинуться: шаг не перескочит край
            return min(s + m * min(1.0, amp * 2.5) * (1.0 + 1.2 * old), flatBase);
          }
          // Толщина края: макушки резкие, низ и старые облака размытые
          float soft(float y) { return min(0.16 * cell.g, mix(0.026, 0.0065, smoothstep(0.0, 0.14, y)) * mix(0.8, 2.2, cell.a * cell.a * cell.a)); }

          // Корни A t² + B t + C = 0 без потери точности; (1e9, 1e9), если луч до высоты не доходит
          vec2 roots(float A, float B, float C) {
            float D = B * B - 4.0 * A * C;
            if (D < 0.0) return vec2(1e9);
            float k = -0.5 * (B + (B < 0.0 ? -1.0 : 1.0) * sqrt(D));
            float a = k / A, b = C / (abs(k) < 1e-12 ? 1e-12 : k);
            return vec2(min(a, b), max(a, b));
          }
          float firstAhead(vec2 r) { return r.x > 0.0 ? r.x : (r.y > 0.0 ? r.y : 1e9); }

          void main() {
            vec3 rd = normalize(vRd);
            vec3 ro = cameraPosition;
            // высота вдоль луча над круглой Землёй: alt(t) ≈ A t² + B t + alt0
            float A = max(dot(rd.xz, rd.xz) / (2.0 * R), 1e-10);
            float B = rd.y + dot(ro.xz, rd.xz) / R;
            float alt0 = ro.y + dot(ro.xz, ro.xz) / (2.0 * R);
            vec2 rb = roots(A, B, alt0 - BASE), rt = roots(A, B, alt0 - TOP);
            float ground = firstAhead(roots(A, B, alt0));
            float t0, t1;
            if (alt0 < BASE) { t0 = firstAhead(rb); t1 = firstAhead(rt); }
            else if (alt0 > TOP) { t0 = firstAhead(rt); t1 = min(firstAhead(rb), rt.y); }
            else { t0 = 0.0; t1 = min(firstAhead(rb), firstAhead(rt)); }
            if (t0 > 1e8 || t0 > ground) { gl_FragColor = vec4(0.0); gl_FragDepthEXT = 1.0; return; }
            // Дальняя дымка: облака тают задолго до горизонта, из-под самого космоса видно дальше
            float fade0 = 20.0 + 4.0 * ro.y, fade1 = 74.0 + 9.0 * ro.y;
            t1 = min(min(t1, ground), fade1);
            if (t0 >= t1) { gl_FragColor = vec4(0.0); gl_FragDepthEXT = 1.0; return; }

            vec3 sun = normalize(uHazeSunDir);
            float day = smoothstep(-0.12, 0.18, sun.y);
            vec3 L = day > 0.02 ? normalize(vec3(sun.x, max(sun.y, 0.05), sun.z)) : vec3(0.3, 0.9, 0.3);
            vec3 sunCol = mix(vec3(1.30, 0.62, 0.28), vec3(1.0, 0.972, 0.925), smoothstep(0.0, 0.42, sun.y)) * 1.78 * day + vec3(0.030, 0.042, 0.075) * (1.0 - day);
            vec3 skyCol = mix(vec3(0.012, 0.018, 0.036), vec3(0.20, 0.30, 0.50), day);
            vec3 gndCol = mix(vec3(0.006, 0.008, 0.012), vec3(0.105, 0.122, 0.148), day);
            float tk = todK(sun);
            if (tk > 0.0) { // закат и ночь: рыжий свет снизу сбоку, тени сизые; ночью только луна и зарево города
              float cEl = todDeg(sun.y) + 1.6, tw = clamp(1.0 + min(cEl, 0.0) / 14.0, 0.0, 1.0); // с высоты облаков солнце видно чуть дольше
              tw *= tw;
              vec3 low = mix(vec3(1.75, 0.50, 0.16), vec3(1.9, 1.25, 0.80), smoothstep(1.0, 12.0, cEl)) * smoothstep(-1.5, 2.4, cEl);
              sunCol = mix(sunCol, low + vec3(0.020, 0.028, 0.046) * (1.0 - tw), tk);
              skyCol = mix(skyCol, mix(vec3(0.0070, 0.0100, 0.0185), vec3(0.082, 0.098, 0.185), tw), tk);
              gndCol = mix(gndCol, mix(vec3(0.0015, 0.0020, 0.0032), vec3(0.060, 0.040, 0.050), tw) + vec3(0.015, 0.010, 0.006) * uCity * (1.0 - tw), tk);
            }
            float mu = dot(rd, L);
            float fwd1 = 0.66 + 0.12 * mu + 2.0 * pow(max(mu, 0.0), 9.0) + 0.25 * max(mu, 0.0);
            float duskK = tk * smoothstep(-8.0, 0.0, todDeg(sun.y)); // на закате сторона к солнцу горит, обратная сизая // рассеяние вперёд: кромка против солнца горит

            float dith = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
            float t = t0, outS = 0.0, lastStep = 0.0; // outS — насколько прошлая точка была снаружи
            bool first = true;
            float direct = 0.0;
            int back = 0; // сколько раз ещё можно отступить к поверхности
            int hits = 0; // сколько точек внутри облака уже посчитано
            vec3 sum = vec3(0.0);
            float alpha = 0.0, depthT = 0.0, weightT = 0.0;
            for (int i = 0; i < 200; i++) {
              if (t > t1 || alpha > 0.985) break;
              float px0 = t * uPix; // размер точки экрана на этом расстоянии
              float fineStep = clamp(px0 * 1.1, 0.0035, 0.06) * (1.0 + float(i) * 0.012); // длинный путь — шаг крупнее, луч всегда доходит
              vec3 p = ro + rd * t;
              vec3 q = vec3(p.x - uCloudTime * 0.004, alt0 + t * (B + A * t) - BASE, p.z);
              float mapLod = clamp(log2(max(px0, 1e-4) * 14.0), 0.0, 5.0);
              float s = shape(q, mapLod);
              float reach = s + 0.05 + 0.14 * min(1.0, cell.g * 3.2);
              if (reach < 0.0) {
                float far = max(cell.b * 0.9 - 0.27, 0.03 + min(px0 * 3.0, 0.06) - reach * 0.45);
                lastStep = max(far, fineStep) * (first ? 0.6 + 0.4 * dith : 1.0);
                t += lastStep;
                first = false;
                back = 3; // вдруг шаг попал сразу внутрь
                outS = 0.06 - reach;
                continue;
              }
              float fine = px0 < 0.05 ? 2.0 : 0.0;
              float ds = surface(q, s, px0, fine);
              float cr = crease, vl = valley, wd = max(soft(q.y), min(px0 * 0.8, 0.10));
              if (ds <= 0.0) { back = back == 2 || back == 1 ? 0 : 3; outS = -ds; lastStep = clamp(-ds * 0.65, fineStep, fineStep * 2.0 + 0.16 * max(cell.g, 0.05)) * (0.7 + 0.5 * dith); t += lastStep; continue; }
              if (back > 0 && ds > wd * 0.3) { // проскочили край: возвращаемся точно на поверхность, без ряби и зерна
                t -= back == 3 ? lastStep * (ds - wd * 0.15) / (ds + outS) : min(ds * 0.6, lastStep * 0.3);
                back--;
                continue;
              }
              back = 0;
              float dens = min(ds / wd, 1.0) * smoothstep(0.01, 0.20, t);
              float stepLen = max(fineStep, wd * 0.45) * (1.0 + 2.0 * alpha);
              // свет: оптический путь к солнцу, шаги удлиняются
              float cellH = max(cell.g, 0.08);
              if (hits == 0 || hits == 2 || hits == 5 || hits == 10) { // в глубине свет меняется плавно: считаем не в каждой точке
                float od = 0.0, face = 1.0, side = 1.0, x = 0.011, px = 0.0;
                for (int k = 0; k < 4; k++) {
                  vec3 ql = q + L * x;
                  float sl = shape(ql, mapLod);
                  if (k == 0) sl = surface(ql, sl, px0 * 1.3, min(fine, 1.0)); else if (k == 1) sl = surface(ql, sl, px0 * 2.0, 0.0); else sl = min(sl, ql.y);
                  if (k == 0) face = clamp(0.5 - 0.5 * (sl - ds) / x, 0.0, 1.0); // повёрнут ли клуб к солнцу
                  if (k == 2) side = clamp(0.5 - 0.5 * (sl - ds) / x, 0.0, 1.0); // то же для крупных куполов
                  od += clamp(sl / 0.02, 0.0, 1.0) * (x - px);
                  px = x; x *= 2.9;
                }
                od *= 130.0;
                direct = 0.62 * exp(-od * 0.60) + 0.30 * exp(-od * 0.13) + 0.07 / (1.0 + od * 0.04);
                direct = mix(direct, 1.25 * exp(-od * 0.75) + 0.05 * exp(-od * 0.13), duskK * 0.85);
                direct *= mix(mix(0.50, 1.10, face) * mix(0.34, 1.15, smoothstep(0.05, 0.85, side)), 1.05, smoothstep(0.012, 0.06, px0)); // издали рельеф мельче точки экрана
              }
              hits++;
              float hgt = clamp(q.y / cellH, 0.0, 1.0);
              float ao = mix(mix(0.30, 1.05, smoothstep(0.42, 0.90, cr)) * mix(0.55, 1.05, smoothstep(0.40, 0.88, vl)), 0.95, smoothstep(0.01, 0.06, px0));
              float inner = exp(-ds * 9.0);
              vec3 amb = skyCol * mix(0.30, 1.0, hgt) * mix(0.45, 1.0, inner) * ao + gndCol * (1.0 - hgt) * mix(0.4, 1.0, inner);
              vec3 c = sunCol * mix(vec3(0.84, 0.95, 1.12), vec3(1.0), smoothstep(0.05, 0.6, direct)) * direct * fwd1 * mix(0.38, 1.08, ao) * mix(0.70, 1.06, smoothstep(0.0, 0.8, hgt)) + amb;
              float a = (1.0 - exp(-dens * stepLen * 190.0)) * (1.0 - smoothstep(fade0, fade1, t)) * (1.0 - alpha);
              sum += c * a;
              alpha += a;
              depthT += t * a;
              weightT += a;
              t += stepLen;
            }
            if (alpha < 0.004) { gl_FragColor = vec4(0.0); gl_FragDepthEXT = 1.0; return; }
            vec3 col = pow(1.0 - exp(-sum / alpha * 1.05), vec3(0.4545)); // плёночное сжатие яркости
            alpha = min(alpha / 0.985, 1.0);
            float tc = depthT / weightT;
            float haze = smoothstep(4.0, fade1 * 0.75, tc) * (1.0 - 0.45 * smoothstep(8.0, 40.0, ro.y)); // сверху воздуха на пути мало
            col = mix(col, hazeAirColor(rd, uHazeSunDir) * mix(mix(0.16, 1.0, day), 1.0, tk), haze * 0.92);
            gl_FragColor = vec4(col * alpha, alpha); // цвет уже умножен на прозрачность — так растягивается без каймы
            // карта плоская, а слой повторяет кривизну: далёкое облако не должно уходить под неё
            if (rd.y < 0.0 && ro.y > BASE) tc = min(tc, (ro.y - 0.72) / -rd.y); // не ниже 2,9 км над картой: горы не прорезают слой полосами
            vec3 fwd = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
            #ifdef USE_LOGDEPTHBUF_EXT
              gl_FragDepthEXT = log2(1.0 + max(tc * dot(rd, fwd), 0.0)) * logDepthBufFC * 0.5;
            #else
              gl_FragDepthEXT = 0.5;
            #endif
          }`
      });
      // Проход 1: облака считаются в уменьшенный буфер (втрое меньше точек) — быстрее и без пиксельной крупы
      const march = new THREE.Mesh(geo, mat);
      march.frustumCulled = false;
      this.marchScene = new THREE.Scene();
      this.marchScene.add(march);
      this.target = new THREE.WebGLRenderTarget(4, 4, { stencilBuffer: false });
      this.target.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType); // расстояние до самого облака
      this.size = new THREE.Vector2();
      // Проход 2: растянуть на кадр с настоящим расстоянием до облака — что перед ним, видно, что за ним, скрыто
      const vert = `
          varying vec2 vUv;
          void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
      const frag = (body) => `
          precision highp float;
          uniform sampler2D uTex, uDepth;
          uniform vec2 uTexel;
          varying vec2 vUv;
          void main() {
            // четыре соседние выборки гасят зерно от сдвига лучей
            vec4 c = 0.25 * (texture2D(uTex, vUv + uTexel * vec2(0.6, 0.25)) + texture2D(uTex, vUv + uTexel * vec2(-0.25, 0.6))
              + texture2D(uTex, vUv + uTexel * vec2(-0.6, -0.25)) + texture2D(uTex, vUv + uTexel * vec2(0.25, -0.6)));
            ${body}
            // самая близкая из соседних глубин: иначе мягкий край обрезается ступеньками
            float z = 1.0;
            for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) z = min(z, texture2D(uDepth, vUv + uTexel * vec2(i, j)).x);
            gl_FragDepthEXT = z;
          }`;
      const uni = { uTex: { value: this.target.texture }, uDepth: { value: this.target.depthTexture }, uTexel: { value: new THREE.Vector2() } };
      const base = { uniforms: uni, vertexShader: vert, transparent: true, depthTest: true, side: THREE.DoubleSide, extensions: { fragDepth: true } };
      const out = new THREE.ShaderMaterial({
        ...base,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        fragmentShader: frag('if (c.a < 0.004) discard; gl_FragColor = c;')
      });
      // Только глубина и только у плотных мест: шлейф или клуб за облаком не рисуется поверх него
      const solid = new THREE.Mesh(geo, new THREE.ShaderMaterial({
        ...base,
        depthWrite: true,
        colorWrite: false,
        fragmentShader: frag('if (c.a < 0.8) discard; gl_FragColor = c;')
      }));
      solid.frustumCulled = false;
      solid.renderOrder = 15.25;
      this.mesh = new THREE.Mesh(geo, out);
      this.mesh.name = 'clouds2';
      this.mesh.frustumCulled = false;
      this.mesh.renderOrder = 15.2; // после карты и теней, до шлейфов (19), гало и вспышек
      // первый проход идёт прямо перед вторым, с той же камерой — облака не отстают от неё ни на кадр
      this.mesh.onBeforeRender = (renderer, sc, camera) => {
        if (!renderer.capabilities.isWebGL2) return;
        if (!this.ready) { this.ready = true; fillShape(renderer, this.shape.image.data); this.shape.needsUpdate = true; }
        const prev = renderer.getRenderTarget();
        this.bake.run(renderer, Math.round(this.uniforms.uCover.value * 20) / 20);
        renderer.getDrawingBufferSize(this.size);
        const w = Math.max(4, Math.round(this.size.x * SCALE)), h = Math.max(4, Math.round(this.size.y * SCALE));
        if (this.target.width !== w || this.target.height !== h) this.target.setSize(w, h);
        uni.uTexel.value.set(1 / w, 1 / h);
        this.uniforms.uPix.value = 2 / (camera.projectionMatrix.elements[5] * h);
        renderer.setRenderTarget(this.target);
        renderer.render(this.marchScene, camera);
        renderer.setRenderTarget(prev);
      };
      // Тени на земле: та же карта облаков, сдвинутая от солнца
      const shade = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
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
          uniform sampler2D uMap;
          uniform vec3 uHazeSunDir;
          uniform float uCloudTime, uPix;
          varying vec3 vPos;
          #include <common>
          #include <logdepthbuf_pars_fragment>
          ${hazeGLSL}
          void main() {
            #include <logdepthbuf_fragment>
            vec3 rd = normalize(vPos - cameraPosition);
            if (cameraPosition.y < 0.6 || rd.y > -0.02) discard;
            float t = -cameraPosition.y / rd.y, sy = max(uHazeSunDir.y, 0.12);
            vec2 g = cameraPosition.xz + rd.xz * t + uHazeSunDir.xz / sy * ${(BASE + 0.06).toFixed(3)} - vec2(uCloudTime * 0.004, 0.0);
            float lod = clamp(log2(max(t * uPix * 14.0 / max(-rd.y, 0.1), 1e-3)), 0.6, 6.0);
            float f = textureLod(uMap, g / ${MAP.toFixed(1)}, lod).r - 0.35;
            float s = smoothstep(-0.03, 0.07, f) * mix(0.46, 0.30, smoothstep(4.0, 40.0, cameraPosition.y)) * smoothstep(0.02, 0.25, uHazeSunDir.y);
            s *= smoothstep(0.6, 2.0, cameraPosition.y) * smoothstep(-0.02, -0.12, rd.y + hazeHorizon(max(cameraPosition.y, 0.0) * 4.0));
            if (s < 0.01) discard;
            gl_FragColor = vec4(0.01, 0.02, 0.05, s);
          }`
      }));
      shade.position.y = 0.55;
      shade.frustumCulled = false;
      shade.renderOrder = 13;
      this.mesh.add(shade);
      this.mesh.add(solid);
      scene.add(this.mesh);
    }

    update(simDt, dt, cover, visible) {
      this.mesh.visible = visible && cover > 0;
      // только время симуляции: на паузе simDt = 0; на ускорениях не быстрее 4×, чтобы облака не неслись
      this.uniforms.uCloudTime.value += Math.min(simDt, dt * 4);
      this.uniforms.uCover.value = cover;
    }

    reset() {
      this.uniforms.uCloudTime.value = 0;
    }
  }

  window.Clouds2 = Clouds2;
})();
