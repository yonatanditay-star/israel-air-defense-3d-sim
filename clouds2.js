/*
 * «Облака 2»: объёмные кучевые облака. Карта облаков (где стоят, высота куполов, возраст) рисуется один раз,
 * дальше луч идёт по ней крупными шагами, а у самой поверхности добавляет клубы разных размеров. Слой на высоте 3,0–6,5 км повторяет кривизну Земли.
 * Плотность считается только от координат карты и накопленного времени симуляции, поэтому облака стоят в мире,
 * а на паузе замирают. Геометрия — один треугольник на весь кадр: ни квадратов, ни отсечения по краям экрана.
 */
(function () {
  const BASE = 0.75, TOP = 2.45; // единицы мира: 1 ед. = 4 км. Низ выше самых высоких гор карты; у каждого облака внутри слоя своя высота

  // Объёмный повторяющийся шум 128³: R — плавный Перлин, G, B, A — скруглённые клубы, 4, 8 и 16 на сторону.
  // Считает видеокарта один раз, при первом включении слоя, частями за несколько кадров: срезы выкладываются на лист
  // и переносятся в объёмную текстуру прямо в видеопамяти, без пересылки в страницу и обратно
  const SHAPE = 128, PARTS = 8;
  // Нарисовать горизонтальную полосу листа
  function strip(renderer, target, scene, camera, k) {
    const h = target.height / PARTS, prev = renderer.getRenderTarget();
    target.scissorTest = true;
    target.scissor.set(0, k * h, target.width, h);
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(prev);
  }
  function makeShape(texture) {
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
    const camera = new THREE.Camera();
    return {
      scene,
      // k: 0…7 — полосы листа, 8 — место под текстуру, 9…24 — перенос срезов, 25 — уменьшенные копии
      part(renderer, k) {
        if (k < PARTS) { strip(renderer, target, scene, camera, k); return; }
        if (k === PARTS) { renderer.initTexture(texture); return; }
        const gl = renderer.getContext(), prev = renderer.getRenderTarget(), z0 = (k - PARTS - 1) * 8;
        renderer.setRenderTarget(target);
        renderer.state.bindTexture(gl.TEXTURE_3D, renderer.properties.get(texture).__webglTexture);
        for (let z = z0; z < Math.min(z0 + 8, SHAPE); z++) gl.copyTexSubImage3D(gl.TEXTURE_3D, 0, 0, 0, z, (z % 16) * SHAPE, (z >> 4) * SHAPE, SHAPE, SHAPE);
        if (z0 >= SHAPE) gl.generateMipmap(gl.TEXTURE_3D);
        renderer.setRenderTarget(prev);
        if (z0 < SHAPE) return;
        target.dispose();
        mat.dispose();
        geo.dispose();
      }
    };
  }

  // Погода на сотни и тысячи километров, своя карта 6400 × 6400 км: фронты и гряды, между ними чистое небо.
  // Значение — какая доля облаков карты здесь стоит: 0 — чистое небо, 1 — все, и они смыкаются в покров
  const WX = 1600, WX_RES = 1024;
  const dryGLSL = `
          uniform sampler2D uWx;
          vec4 sky(vec2 p) { return textureLod(uWx, p / ${WX.toFixed(1)} + 0.5, 0.0); }
          float weather(vec2 p) { return sky(p).r + (uCover - 0.8) * (uCover < 0.8 ? 0.62 : 2.2); }
          // к краю скопления облака становятся ниже и мельче и сходят на нет: ни стен, ни дыр
          // узор скоплений берётся только из погоды: своя карта облаков повторяется каждые 384 км, и с орбиты это было бы видно
          float absent(float wx) { float x = clamp((0.45 - wx) / 0.30, 0.0, 1.0); return 0.50 * x * x * (1.5 - 0.5 * x); }
          // в плотной погоде облака шире и смыкаются в покров. От расстояния до камеры это не зависит: иначе при зуме облаков становилось бы то больше, то меньше
          float thick(float wx) { return 0.22 * smoothstep(0.42, 0.90, wx); }`;
  const wxFrag = `
        precision highp float;
        varying vec2 vXz;
        float h2(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
        float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + 1.0), f.x), f.y); }
        float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * vn(p); p = mat2(1.62, 1.18, -1.18, 1.62) * p + 17.3; a *= 0.5; } return s / 0.97; }
        void main() {
          vec2 km = (vXz - 0.5) * ${(WX * 4).toFixed(1)};
          // воздух закручен: границы фронтов изгибаются, а не идут по линейке
          vec2 q = km + 760.0 * (vec2(fbm(km / 1050.0 + 3.1), fbm(km / 1050.0 + 41.7)) - 0.5);
          q += 190.0 * (vec2(fbm(km / 260.0 + 9.2), fbm(km / 260.0 + 71.3)) - 0.5);
          vec2 w = vec2(q.x * 0.83 - q.y * 0.56, q.x * 0.56 + q.y * 0.83); // вдоль и поперёк ветра
          float front = fbm(vec2(w.x / 1900.0, w.y / 520.0) + 5.0);
          float field = fbm(vec2(w.x / 330.0, w.y / 150.0) + 23.0);
          float street = fbm(vec2(w.x / 120.0, w.y / 30.0) + 61.0);
          float north = smoothstep(450.0, -700.0, km.y + 0.22 * km.x); // зимой к северу облачно, над пустынями на юге почти чисто
          // скопления и просветы в десятки километров: они здесь, а не в повторяющейся карте облаков, поэтому узор нигде не повторяется
          vec2 r = km + 26.0 * (vec2(fbm(km / 70.0 + 3.7), fbm(km / 70.0 + 55.1)) - 0.5);
          float crowd = fbm(r / 62.0 + 11.0) - 0.5, rows = fbm(vec2(r.x * 0.9 - r.y * 0.44, 3.0 * (r.x * 0.44 + r.y * 0.9)) / 58.0 + 31.0) - 0.5;
          float c = (front - 0.5) * 1.5 + (field - 0.5) * 1.15 + (street - 0.5) * 0.70 + crowd * 0.55 + rows * 0.40 + mix(-0.30, 0.10, north);
          float d = 0.33 + c * 1.9;
          float near = 1.0 - smoothstep(120.0, 420.0, length(km)); // над Израилем облака есть всегда
          d = mix(d, clamp(0.44 + (field - 0.5) * 1.0 + (street - 0.5) * 0.5 + crowd * 0.9 + rows * 0.6, 0.10, 0.66), near);
          // G — насколько выше обычного стоят облака в этих краях
          float lift = clamp(0.5 + (fbm(km / 210.0 + 83.0) - 0.5) * 1.5 + (fbm(km / 42.0 + 19.0) - 0.5) * 0.9, 0.0, 1.0);
          gl_FragColor = vec4(clamp(d, -0.2, 1.0), lift, 0.0, 1.0);
        }`;
  // Карта облаков: повторяющийся квадрат 384 × 384 км. Каждое облако — куча куполов на общем плоском основании.
  // R — «сила» формы (положительна внутри), G — высота купола, B — расстояние до ближайшего облака, A — насколько оно поднято.
  // Рисуется видеокартой один раз и заново только при смене облачности
  const MAP = 96, MAP_RES = 2048;
  function makeBake(uniforms) {
    const make = () => {
      const t = new THREE.WebGLRenderTarget(MAP_RES, MAP_RES, { depthBuffer: false, stencilBuffer: false, type: THREE.HalfFloatType, format: THREE.RGBAFormat });
      t.texture.wrapS = t.texture.wrapT = THREE.RepeatWrapping;
      t.texture.magFilter = THREE.LinearFilter;
      t.texture.minFilter = THREE.LinearMipmapLinearFilter;
      return t;
    };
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
        void setId(int id, int k) { seed = hash(uint(id) + hash(uint(k) * 7919U)); }
        // Сетка ячеек повёрнута на целочисленный вектор ab: карта остаётся повторяющейся, а ряды не идут вдоль осей
        int wrapId(ivec2 c, ivec2 ab) { int N = ab.x * ab.x + ab.y * ab.y, v = (ab.y * c.x + ab.x * c.y) % N; return v < 0 ? v + N : v; }
        vec2 toCell(vec2 x, vec2 ab) { return vec2(ab.x * x.x + ab.y * x.y, ab.x * x.y - ab.y * x.x) / L; }
        float corner(ivec2 i, ivec2 ab, int k) { setId(wrapId(i, ab), k); return rnd(); }
        float latt(vec2 x, ivec2 ab, int k) { // повторяющийся плавный шум
          x = toCell(x, vec2(ab));
          ivec2 i = ivec2(floor(x)); vec2 f = fract(x); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(corner(i, ab, k), corner(i + ivec2(1, 0), ab, k), f.x), mix(corner(i + ivec2(0, 1), ab, k), corner(i + ivec2(1, 1), ab, k), f.x), f.y);
        }
        float F = -0.35, H = 0.25, E = -0.85;
        vec2 up = vec2(0.0); // высоты соседних облаков с весом: между слившимися облаками переход плавный, без уступа
        vec3 ring = vec3(0.0); // с каких сторон стоят купола: xy — сумма направлений, z — сколько их
        void dome(vec2 d, float r, float h, float lift) {
          float q = dot(d, d) / (r * r);
          float f = q < 1.0 ? h * (1.0 - q) * 0.5 : max(clamp(h / r, 0.5, 1.0) * (r - length(d)), -0.35); // снаружи — просто расстояние
          float w = clamp(1.0 - (sqrt(q) - 1.0) / 0.7, 0.0, 1.0) * smoothstep(0.10, 0.18, r); // только большие облака: мелочь не слипается
          ring += w * vec3(d / max(length(d), 1e-4), 1.0);
          E = max(E, r - length(d));
          up += vec2(lift, 1.0) * exp(16.0 * f);
          float k = 0.035, m = clamp(0.5 + 0.5 * (f - F) / k, 0.0, 1.0);
          H = mix(H, h, m);
          F = mix(F, f, m) + k * m * (1.0 - m) * 0.5;
        }
        // Где облакам быть: скопления и просветы разного размера, от сотен до десятка километров
        float crowd(vec2 o) {
          o += 9.0 * (vec2(latt(o, ivec2(5, 2), 80), latt(o, ivec2(4, 3), 81)) - 0.5); // границы скоплений извилисты
          float a = latt(o, ivec2(3, 2), 90), b = latt(o, ivec2(6, 5), 91), c = latt(o, ivec2(9, 14), 92), d = latt(o, ivec2(31, 18), 93);
          // гряды: кучевые облака тянутся рядами по ветру, через 10-15 км
          float e = latt(vec2(o.x - 3.0 * o.y, o.x), ivec2(8, 5), 94);
          return 0.5 + 1.25 * (0.24 * a + 0.24 * b + 0.18 * c + 0.12 * d + 0.22 * e - 0.5);
        }
        float turn(vec2 o) { return 0.82 * (1.0 - smoothstep(0.34, 0.64, crowd(o))); } // черёд: в середине скопления облака стоят почти в любую погоду
        // ab — сетка поиска (ab.x² + ab.y² ячеек на карту), cnt — куполов в облаке, size — размер, tall — высота, many — облаков на ячейку
        void layer(ivec2 ab, int near, int k, int cnt, float size, float tall, float many, float rise) {
          vec2 fab = vec2(ab);
          float N = dot(fab, fab);
          ivec2 c0 = ivec2(floor(toCell(vXz, fab)));
          for (int j = -near; j <= near; j++) for (int i = -near; i <= near; i++) for (int t = 0; t < 4; t++) {
            // в ячейке от нуля до четырёх облаков в случайных местах: где-то они сбиваются в кучу, где-то пусто
            ivec2 c = c0 + ivec2(i, j);
            int id = wrapId(c, ab);
            setId(id, k + t);
            float chance = rnd() * 4.0 / many;
            if (chance > 1.0) continue;
            vec2 g = vec2(c) + vec2(rnd(), rnd());
            vec2 o = vec2(fab.x * g.x - fab.y * g.y, fab.y * g.x + fab.x * g.y) * L / N;
            float age = turn(o);
            float big = rnd();
            float s = size * mix(0.32, 1.45, big * big) * mix(1.15, 0.70, smoothstep(0.1, 0.8, age)) * (1.0 + 2.4 * max(uCover - 0.8, 0.0)); // почти сплошная облачность — облака шире и смыкаются
            float ht = tall * mix(0.35, 1.0, rnd() * rnd()) * s / size;
            float ang = rnd() * 3.14159;
            // высота у каждого облака своя, но у слипшихся соседей близкая: иначе на стыке вставала бы отвесная стена
            float lift = clamp(0.5 + 1.5 * (0.60 * latt(o, ivec2(36, 25), 95) + 0.40 * latt(o, ivec2(17, 12), 96) - 0.5), 0.0, 1.0);
            lift = rise * (0.85 * lift + 0.15 * fract(ang * 41.7));
            float el = mix(0.45, 1.0, rnd());
            vec2 ax = vec2(cos(ang), sin(ang));
            vec2 d0 = vXz - o; // o уже возле точки: ячейки не заворачиваются
            if (dot(d0, d0) > 4.0 * s * s + 1.0) { E = max(E, 1.45 * s - length(d0)); continue; }
            for (int b = 0; b < cnt; b++) {
              float a = rnd() * 6.28318, rr = sqrt(float(b) / float(cnt)) * mix(0.75, 1.1, rnd());
              vec2 u = vec2(cos(a), sin(a) * el) * rr * s;
              u = vec2(u.x * ax.x - u.y * ax.y, u.x * ax.y + u.y * ax.x);
              float r = s * mix(0.24, 0.44, rnd()) * (1.0 - 0.35 * rr);
              float h = ht * mix(1.0, 0.28, rr) * mix(0.6, 1.0, rnd());
              dome(d0 - u, r, clamp(min(h, r * mix(0.7, 1.7, smoothstep(0.05, 0.30, r))), 0.05, 0.66), lift);
            }
          }
        }
        void main() {
          layer(ivec2(38, 21), 1, 10, 18, 0.74, 0.70, 1.35, 0.38);
          layer(ivec2(64, 71), 2, 20, 9, 0.31, 0.34, 1.9, 0.60);
          layer(ivec2(161, 104), 2, 30, 5, 0.125, 0.12, 1.8, 0.64);
          // просвет, со всех сторон окружённый куполами, затянут: сквозных дыр посреди облака нет
          float shut = smoothstep(1.5, 2.3, ring.z) * (1.0 - smoothstep(0.35, 0.65, length(ring.xy) / max(ring.z, 1e-3)));
          F = mix(F, max(F, 0.07), shut);
          E = mix(E, max(E, 0.05), shut);
          gl_FragColor = vec4(F + 0.35, H, -E, up.x / max(up.y, 1e-6));
        }`
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(mesh);
    const camera = new THREE.Camera();
    // Погода рисуется один раз, вместе с первой картой
    const wx = new THREE.WebGLRenderTarget(WX_RES, WX_RES, { depthBuffer: false, stencilBuffer: false, type: THREE.HalfFloatType, format: THREE.RGBAFormat });
    wx.texture.magFilter = wx.texture.minFilter = THREE.LinearFilter;
    wx.texture.generateMipmaps = false;
    const wxScene = new THREE.Scene(), wxMesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      vertexShader: 'varying vec2 vXz; void main() { vXz = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: wxFrag
    }));
    wxMesh.frustumCulled = false;
    wxScene.add(wxMesh);
    let now = null, next = null, k = 0, sky = false;
    return {
      scene,
      wxScene,
      get target() { return now; },
      // Новая карта рисуется в стороне, по полосе за кадр, и встаёт на место целиком
      step(renderer, cover) {
        if (!sky) {
          const prev = renderer.getRenderTarget();
          renderer.setRenderTarget(wx);
          renderer.render(wxScene, camera);
          renderer.setRenderTarget(prev);
          uniforms.uWx.value = wx.texture;
          sky = true;
        }
        if (!next && uni.uCover.value === cover) return true;
        if (!next || uni.uCover.value !== cover) { next = next || make(); k = 0; uni.uCover.value = cover; }
        next.texture.generateMipmaps = k === PARTS - 1;
        strip(renderer, next, scene, camera, k++);
        if (k < PARTS) return !!now;
        if (now) now.dispose();
        now = next;
        next = null;
        uniforms.uMap.value = now.texture;
        return true;
      }
    };
  }

  class Clouds2 {
    // phone — телефон: облака считаются мельче и короче
    constructor(scene, hazeU, hazeGLSL, phone) {
      this.points = phone ? 0.16e6 : 0.52e6; // сколько точек считать за кадр (на экране 1920×1080 это половина разрешения); остальное добирают соседние кадры
      this.uniforms = {
        uShape: { value: null },
        uHazeSunDir: hazeU.uHazeSunDir,
        uTodDip: hazeU.uTodDip,
        uCloudTime: { value: 0 },
        uJit: { value: new THREE.Vector2() },
        uFrame: { value: 0 },
        uMoonDir: hazeU.uTodMoon || { value: new THREE.Vector3(0.3, 0.9, 0.3).normalize() },
        uFlash: { value: Array.from({ length: 4 }, () => new THREE.Vector4()) },
        uNlOn: hazeU.uNlOn || { value: 0 },
        uNlWide: hazeU.uNlWide || { value: null },
        uNlLev: hazeU.uNlLev || { value: null },
        uNlWideR: hazeU.uNlWideR || { value: new THREE.Vector4() },
        uNlLevR: hazeU.uNlLevR || { value: new THREE.Vector4() },
        uCover: { value: 0.55 },
        uMap: { value: null },
        uWx: { value: null },
        uPix: { value: 0.002 }
      };
      this.bake = makeBake(this.uniforms);
      const shape = new THREE.DataTexture3D(null, SHAPE, SHAPE, SHAPE);
      shape.format = THREE.RGBAFormat;
      shape.type = THREE.UnsignedByteType;
      shape.wrapS = shape.wrapT = shape.wrapR = THREE.RepeatWrapping;
      shape.minFilter = THREE.LinearMipmapLinearFilter;
      shape.magFilter = THREE.LinearFilter;
      shape.generateMipmaps = true;
      shape.unpackAlignment = 1;
      this.shape = shape;
      this.uniforms.uShape.value = shape;
      this.live = 0;
      this.noise = makeShape(shape);
      this.stage = 0; // 0 — шейдеры ещё не собраны, 1…26 — считается шум, 27 — карта, 28 — слой готов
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
          uniform vec2 uJit;
          void main() {
            vec3 dir = vec3((position.x + uJit.x + projectionMatrix[2][0]) / projectionMatrix[0][0], (position.y + uJit.y + projectionMatrix[2][1]) / projectionMatrix[1][1], -1.0);
            vRd = (vec4(dir, 0.0) * viewMatrix).xyz;
            gl_Position = vec4(position.xy, 0.0, 1.0);
          }`,
        fragmentShader: `
          precision highp float;
          precision highp sampler3D;
          uniform sampler3D uShape;
          uniform vec3 uHazeSunDir;
          uniform float uCloudTime, uCover;
          uniform sampler2D uMap;
          uniform float uPix, uFrame, uNlOn;
          uniform vec3 uMoonDir;
          uniform vec4 uFlash[4], uNlWideR, uNlLevR;
          uniform sampler2D uNlWide, uNlLev;
          #define STEPS ${phone ? 130 : 170}
          #define FINE ${phone ? '0.0100' : '0.0070'}
          #ifdef USE_LOGDEPTHBUF_EXT
            uniform float logDepthBufFC;
          #endif
          varying vec3 vRd;
          ${hazeGLSL}
          const float BASE = ${BASE.toFixed(3)}, TOP = ${TOP.toFixed(3)}, R = 1592.75, MAP = ${MAP.toFixed(1)};

          float ly = 0.0, rise = 0.0; // высота над серединой низа своего облака; на сколько подняты облака в этих краях
          float wx = 1.0, off = 0.0, grow = 0.0; // погода в этом месте; насколько убрано здешнее облако
          ${dryGLSL}
          vec4 cell; // карта в последней точке
          // Грубая форма: примерное расстояние до поверхности облака, внутри > 0; y — высота над основанием
          float shape(vec3 q, float lod) {
            cell = textureLod(uMap, q.xz / MAP, lod);
            off = absent(wx);
            cell.g = max(cell.g - 2.0 * off, 0.03); // уходящее облако оседает целиком, а не остаётся столбом
            off -= grow;
            float h = max(cell.g, 0.04);
            ly = q.y - 0.10 - 0.34 * h - (cell.a + 0.14 * rise) * (1.0 - 0.45 * clamp(grow * 4.5, 0.0, 1.0)); // в сплошном покрове облака стоят ровнее
            float v = ly - 0.16 * h; // бока чуть шире основания
            // низ не срезан, а выпуклый: к середине облака он ниже, к краям поднимается
            if (v < 0.0) { float b = cell.r - 0.35 - off - 0.016 * (1.0 - smoothstep(0.05, 0.10, cell.g)) - v * v / (0.55 * h); return b < 0.0 ? b * mix(1.0, 0.45, smoothstep(0.0, 0.05, -v)) : b; }
            return cell.r - 0.35 - off - 0.016 * (1.0 - smoothstep(0.05, 0.10, cell.g)) - (v < h ? v * v / (2.0 * h) : mix(v - 0.5 * h, min(v * v / (2.0 * h), 1.7 * v - 1.2 * h), smoothstep(0.0, 0.05, grow))); // разросшееся облако округлое: прямой скат дал бы колпак
          }
          float hem() { return 1.0 - smoothstep(0.01, 0.11, cell.r - 0.35 - off); } // 1 у тонкой кромки облака
          float valley; // то же для крупных куполов
          float crease; // 0 в складке между клубами, 1 на макушке клуба
          // Настоящая поверхность: до девяти размеров клубов на грубой форме. px — размер точки экрана в мире
          float surface(vec3 q, float s, float px, float fine) {
            float amp = min(1.0, cell.g * 3.2), old = (1.0 - smoothstep(0.20, 0.45, wx)) * (1.0 - smoothstep(0.12, 0.30, cell.g)); // старое облако тает: рвётся на клочья
            float low = 1.0 - smoothstep(0.0, 0.40, ly / max(cell.g, 0.05)); // у основания край рваный, а не клубящийся
            vec3 u = q - vec3(0.0, uCloudTime * 0.0006, 0.0);
            vec4 a = textureLod(uShape, u * 0.43 + 0.21, max(log2(px * 55.0), 0.0));
            u.xz += (a.r - 0.5) * 0.12;
            vec4 b = textureLod(uShape, u * 1.13, max(log2(px * 145.0), 0.0));
            float tiny = 1.0 - smoothstep(0.08, 0.28, cell.g); // маленькие облака — рваные, а не подушки
            float m = 0.0, n = (b.g - 0.62) * 0.20 + (b.b - 0.62) * 0.10 + (b.a - 0.62) * 0.055 + (a.g - 0.6) * 0.16;
            valley = a.g * 0.45 + b.g * 0.55;
            crease = b.g * 0.35 + b.b * 0.35 + b.a * 0.30;
            // снизу облако тоже из клубов: одни свисают, между ними впадины
            float under = 1.0 - smoothstep(-0.10, 0.22, ly / max(cell.g, 0.05));
            n += under * ((a.g - 0.58) * 0.50 + (b.g - 0.60) * 0.24);
            n *= amp * (1.0 + 0.5 * old);
            if (n > 0.0) n *= smoothstep(mix(-0.035, -0.10, tiny), mix(0.025, 0.0, tiny), s) / (1.0 + 9.0 * n); // оторванные клочья над куполом не висят
            else n /= 1.0 - 4.5 * n; // глубокая складка не отрезает макушку от облака
            float core = smoothstep(0.02, 0.12, cell.r - 0.35 - off) * (1.0 - smoothstep(0.35, 0.70, ly / max(cell.g, 0.05))) * smoothstep(-0.25, 0.05, ly / max(cell.g, 0.05)); // толща облака: складки не пробивают её насквозь
            if (n < 0.0) n *= 1.0 - 0.93 * core;
            if (n < 0.0) n *= 1.0 - 0.45 * under * smoothstep(0.03, 0.12, cell.r - 0.35 - off);
            n *= 1.0 - 0.35 * hem() * (1.0 - tiny);
            s += n - 0.02 * old;
            // мелкие клубы читаем только у самой поверхности: дальше они ничего не решают
            if (fine > 0.0 && s > -0.05 - 0.05 * old - 0.05 * tiny) {
              vec3 v = vec3(u.x * 0.8 - u.z * 0.6, u.y, u.x * 0.6 + u.z * 0.8);
              vec4 c = textureLod(uShape, v * 5.3, max(log2(px * 680.0), 0.0));
              m = (c.g * 0.040 + c.b * 0.022 + c.a * 0.012 - 0.046) * mix(1.0, 0.7, low) * (1.0 + 1.6 * tiny) - 0.012 * tiny;
              crease = crease * 0.7 + (c.g * 0.5 + c.b * 0.3 + c.a * 0.2) * 0.3;
              if (px < 0.008 && fine > 1.0) {
                vec4 e = textureLod(uShape, v.zxy * 27.0, max(log2(px * 3450.0), 0.0));
                float near = 1.0 - px * 125.0;
                m += (e.g * 0.013 + e.b * 0.008 - 0.013) * near;
                crease = mix(crease, crease * 0.65 + (e.g * 0.6 + e.b * 0.4) * 0.35, near);
              }
            }
            else if (fine > 0.0) s += 0.034 + 0.03 * tiny; // насколько мелкие клубы могли бы выдвинуться: шаг не перескочит край
            if (m < 0.0) m *= 1.0 - 0.93 * core;
            m *= 1.0 - 0.6 * hem(); // тонкая кромка тает дымкой, а не рассыпается крошкой
            return s + m * min(1.0, amp * 4.0) * (1.0 + 1.2 * old);
          }
          // Толщина края: макушки резкие, низ и старые облака размытые
          float soft(float y) { return min(mix(0.42, 0.16, smoothstep(0.08, 0.28, cell.g)) * cell.g, mix(0.017, 0.0058, smoothstep(0.0, 0.14, y)) * mix(2.0, 0.8, smoothstep(0.10, 0.50, wx)) * (1.0 + 2.2 * hem())); }

          // Корни A t² + B t + C = 0 без потери точности; (1e9, 1e9), если луч до высоты не доходит
          vec2 roots(float A, float B, float C) {
            float D = B * B - 4.0 * A * C;
            if (D < 0.0) return vec2(1e9);
            float k = -0.5 * (B + (B < 0.0 ? -1.0 : 1.0) * sqrt(D));
            float a = k / A, b = C / (abs(k) < 1e-12 ? 1e-12 : k);
            return vec2(min(a, b), max(a, b));
          }
          // Где луч проходит высоту h: первое и второе место. До tb слой плоский, дальше загибается
          vec2 cross2(float A, float B, float y0, float tb, float h) {
            vec2 r = roots(A, B, y0 + B * tb - h);
            r = vec2(r.x < 1e8 && r.x > 0.0 ? r.x + tb : 1e9, r.y < 1e8 && r.y > 0.0 ? r.y + tb : 1e9);
            float l = abs(B) < 1e-9 ? -1.0 : (h - y0) / B;
            return l > 0.0 && l <= tb ? vec2(l, r.y) : vec2(min(r.x, r.y), r.y);
          }

          float cityAt(vec2 p) { // размытые огни городов под облаком
            vec2 a = p * uNlLevR.zw + uNlLevR.xy, b = p * uNlWideR.zw + uNlWideR.xy;
            bool in1 = min(min(a.x, a.y), min(1.0 - a.x, 1.0 - a.y)) > 0.0;
            return in1 ? textureLod(uNlLev, a, 3.0).r : textureLod(uNlWide, b, 2.0).r;
          }
          float hg(float mu, float g) { return (1.0 - g * g) / pow(max(1.0 + g * g - 2.0 * g * mu, 1e-3), 1.5); }

          void main() {
            vec3 rd = normalize(vRd);
            vec3 ro = cameraPosition;
            // Высота вдоль луча: карта плоская, и слой над ней тоже плоский — облако стоит над своей точкой карты с любого расстояния.
            // Вниз он загибается только у самого края видимой карты (дальше FLAT), чтобы облака не висели за краем Земли.
            // Изгиб по всему слою нельзя: карта не изогнута, и при каждом наезде и отъезде облака ехали бы по ней на десятки километров
            float B = rd.y;
            float alt0 = ro.y, H = max(alt0, 0.0), side = length(rd.xz);
            float edge = min(0.4 * sqrt(12742.0 * 4.0 * H + 16.0 * H * H), 1075.0); // докуда видна карта, как в hazeHorizon
            float flatK = 0.85 * smoothstep(0.5, 3.0, H); // из-под облаков небо круглое, как настоящее
            float bendR = mix(0.5 / R, H / max(4.0 * edge * edge * (1.0 - flatK), 1e-3), smoothstep(5.0, 30.0, H));
            float A = max(side * side * bendR, 1e-10), tb = flatK * edge / max(side, 1e-4);
            vec2 rb = cross2(A, B, alt0, tb, BASE), rt = cross2(A, B, alt0, tb, TOP);
            float ground = cross2(A, B, alt0, tb, 0.0).x;
            float t0, t1;
            if (alt0 < BASE) { t0 = rb.x; t1 = rt.x; }
            else if (alt0 > TOP) { t0 = rt.x; t1 = min(rb.x, rt.y); }
            else { t0 = 0.0; t1 = min(rb.x, rt.x); }
            gl_FragColor = vec4(0.0); gl_FragDepthEXT = 1.0;
            if (t0 > 1e8 || t0 > ground) return;
            // Дальняя дымка: облака тают задолго до горизонта, из-под самого космоса видно дальше
            float fade0 = 75.0 + 6.0 * ro.y, fade1 = 150.0 + 9.0 * ro.y, air = 74.0 + 9.0 * ro.y;
            t1 = min(min(t1, ground), fade1);
            if (t0 >= t1) return;

            vec3 sun = normalize(uHazeSunDir);
            float day = smoothstep(-0.12, 0.18, sun.y), tk = todK(sun), night = tk * (1.0 - smoothstep(-9.0, -4.0, todDeg(sun.y)));
            vec3 L = night > 0.5 ? uMoonDir : normalize(vec3(sun.x, max(sun.y, 0.045), sun.z));
            vec3 sunCol = mix(vec3(1.30, 0.62, 0.28), vec3(1.0, 0.965, 0.91), smoothstep(0.0, 0.42, sun.y)) * 1.95 * day;
            vec3 skyCol = mix(vec3(0.012, 0.018, 0.036), vec3(0.205, 0.330, 0.560), day);
            vec3 gndCol = mix(vec3(0.006, 0.008, 0.012), vec3(0.300, 0.335, 0.385), day);
            if (tk > 0.0) { // закат: рыжий свет сбоку, тени сизые; ночь: луна и зарево городов снизу
              float cEl = todDeg(sun.y) + 1.6, tw = clamp(1.0 + min(cEl, 0.0) / 14.0, 0.0, 1.0); // с высоты облаков солнце видно чуть дольше
              tw *= tw;
              vec3 low = mix(vec3(2.6, 0.98, 0.42), vec3(2.3, 1.55, 1.00), smoothstep(1.0, 12.0, cEl)) * smoothstep(-1.5, 2.4, cEl);
              sunCol = mix(sunCol, low + vec3(0.066, 0.080, 0.112) * night, tk);
              skyCol = mix(skyCol, mix(vec3(0.0034, 0.0050, 0.0098), vec3(0.070, 0.088, 0.175), tw), tk);
              gndCol = mix(gndCol, mix(vec3(0.0012, 0.0016, 0.0026), vec3(0.090, 0.062, 0.088), tw), tk);
            }
            float mu = dot(rd, L);
            // Свет в облаке отражается от капель много раз: каждый следующий порядок слабее, но проходит глубже и рассеян ровнее
            vec4 ph;
            { float g = 1.0; for (int k = 0; k < 4; k++) { ph[k] = min(mix(hg(mu, 0.72 * g), hg(mu, -0.22 * g), 0.55), 3.2); g *= 0.55; } }
            ph *= vec4(1.0, 0.62, 0.40, 0.26) * 0.42;

            float dith = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uFrame * 0.61803399);
            float veil = 0.0, t = t0 + dith * clamp(t0 * uPix, 0.004, 0.05), alpha = 0.0, depthT = 0.0, lit = 0.0, lam = 0.0, city = -1.0;
            int hits = 0;
            vec3 sum = vec3(0.0);
            for (int i = 0; i < STEPS; i++) {
              if (t > t1 || alpha > 0.97) break;
              float px0 = t * uPix; // размер точки экрана на этом расстоянии
              float fineStep = clamp(px0 * 1.1, FINE, 0.06) * (1.0 + float(i) * 0.02); // длинный путь — шаг крупнее, луч всегда доходит
              vec3 p = ro + rd * t;
              vec3 q = vec3(p.x - uCloudTime * 0.004, alt0 + t * B + A * max(t - tb, 0.0) * max(t - tb, 0.0) - BASE, p.z);
              float mapLod = clamp(log2(max(px0, 1e-4) * 14.0), 0.0, 5.0);
              if (i % 6 == 0) { wx = weather(q.xz); rise = sky(q.xz).g; }
              // малая добавка вдали возвращает мелочь, которая меньше точки экрана: закрытого неба столько же, сколько вблизи
              grow = thick(wx) + 0.028 * smoothstep(0.04, 0.30, px0);
              float s = shape(q, mapLod);
              float reach = s + 0.05 + 0.14 * min(1.0, cell.g * 3.2) + 0.03 * (1.0 - smoothstep(0.08, 0.28, cell.g));
              float jit = 0.75 + 0.5 * dith; // сдвиг свой у каждого кадра: соседние кадры складываются в гладкую картинку
              // над облаком и под ним «сила» формы растёт быстрее расстояния: шаг не длиннее настоящего просвета, иначе луч проскочит облако
              float gap = max(ly - 1.16 * cell.g, -ly - 0.45 * cell.g);
              if (reach < 0.0) { t += max(max(cell.b * 0.9 - 0.27 - 2.0 * grow + 0.5 * max(off + grow, 0.0), 0.03 + min(px0 * 3.0, 0.06) + 0.003 * (t - t0) + min(-reach * 0.45, 0.04 + 0.6 * max(gap, 0.0))), fineStep) * jit; continue; }
              float ds = surface(q, s, px0, px0 < 0.05 && alpha < 0.75 ? 2.0 : 0.0);
              float cr = crease, vl = valley, wd = max(soft(max(ly + 0.10 * cell.g, 0.0)), min(px0 * 0.8, 0.10));
              // к поверхности подходим, не перескакивая её: дырок и рваных точек нет, возвращаться не нужно
              if (ds <= 0.0) { t += clamp(-ds * 0.55, fineStep * 0.7, fineStep + 0.10 * max(cell.g, 0.05)) * jit; continue; }
              float thin = smoothstep(0.05, 0.26, cell.g); // маленькое облачко просвечивает
              float dens = smoothstep(0.0, 1.0, ds / wd) * mix(0.20, 1.0, thin) * smoothstep(0.01, 0.12, t);
              float stepLen = max(fineStep, wd * mix(0.30, 0.45, thin)) * (1.0 + 2.5 * alpha) * jit;
              float cellH = max(cell.g, 0.08), hgt = clamp((ly + 0.25 * cellH) / (1.25 * cellH), 0.0, 1.0);
              if (hits == 0 || hits == 3 || hits == 9 || hits == 20) { // в глубине свет меняется плавно: считаем не в каждой точке
                vec4 keep = cell;
                float od = 0.0, x = 0.012, px = 0.0, face = 1.0;
                for (int k = 0; k < 5; k++) { // сколько облака на пути к солнцу: шаги удлиняются, видно и клуб рядом, и соседнюю башню
                  vec3 ql = q + L * x;
                  float sl = shape(ql, mapLod);
                  if (k < 2) sl = surface(ql, sl, px0 * 1.4 + 0.002 * float(k), k == 0 && px0 < 0.02 ? 1.0 : 0.0);
                  if (k < 2) face *= mix(k == 0 ? 0.66 : 0.50, k == 0 ? 1.10 : 1.14, smoothstep(-0.75, 0.55, (ds - sl) / x)); // освещён ли бок клуба: мелкого и среднего
                  od += smoothstep(-0.01, 0.05, sl) * (x - px);
                  px = x; x *= 2.75;
                }
                od *= 62.0 * mix(0.30, 1.0, thin);
                float e = max(0.06, px0 * 1.3); // куда смотрит бок облака: видно с любого расстояния
                vec3 g = vec3(shape(q + vec3(e, 0.0, 0.0), mapLod), shape(q + vec3(0.0, e, 0.0), mapLod), shape(q + vec3(0.0, 0.0, e), mapLod)) - s;
                lam = -dot(g, L) / max(length(g), 1e-4);
                cell = keep;
                lit = dot(ph, vec4(exp(-od), exp(-od * 0.42), exp(-od * 0.17), exp(-od * 0.06)));
                lit *= mix(face, 0.95, max(smoothstep(0.03, 0.20, px0) * 0.8, 0.7 - 0.7 * thin)) * mix(0.24, 1.20, smoothstep(-0.45, 1.0, lam));
              }
              hits++;
              float ao = mix(mix(0.44, 1.10, smoothstep(0.48, 0.90, cr)) * mix(0.50, 1.10, smoothstep(0.46, 0.88, vl)), 0.84, max(smoothstep(0.03, 0.16, px0) * 0.8, 0.7 - 0.7 * thin));
              ao *= sqrt(max(ao, 0.0));
              ao = mix(ao, 0.80, 0.55 * night); // ночью мелкие ямки между клубами смотрелись бы чёрными дырками
              float inner = exp(-ds * 9.0);
              vec3 c = sunCol * lit * mix(0.42, 1.08, ao) + skyCol * mix(0.30, 1.0, hgt) * mix(0.45, 1.0, inner) * ao;
              vec3 up = gndCol;
              if (uNlOn > 0.0 && tk > 0.0) { // город подсвечивает облако снизу
                if (city < 0.0) city = cityAt(p.xz) * uNlOn * night;
                up += vec3(0.085, 0.046, 0.020) * city;
              }
              up *= mix(1.0, mix(0.50, 1.25, smoothstep(0.45, 0.85, vl)) * mix(0.72, 1.12, smoothstep(0.48, 0.85, cr)), 1.0 - 0.7 * smoothstep(0.03, 0.20, px0)); // клубы на изнанке светлее впадин между ними
              c += up * (1.0 - hgt * 0.92) * mix(0.4, 1.0, inner);
              for (int k = 0; k < 4; k++) { // вспышка перехвата и пламя освещают облако рядом
                if (uFlash[k].w <= 0.0) break;
                vec3 fd = uFlash[k].xyz - p;
                float r2 = dot(fd, fd);
                c += vec3(1.0, 0.66, 0.36) * uFlash[k].w * exp(-r2 * 0.6) / (r2 * 6.0 + 0.08) * mix(0.4, 1.0, ao);
              }
              float a = (1.0 - exp(-dens * stepLen * 170.0)) * (1.0 - smoothstep(fade0, fade1, t)) * (1.0 - alpha);
              sum += c * a;
              alpha += a;
              veil += a * mix(1.0, mix(0.50, 1.0, smoothstep(0.30, 0.85, wx)), smoothstep(0.06, 0.40, px0)); // с орбиты края облачных полей просвечивают
              depthT += t * a;
              t += stepLen;
            }
            if (alpha < 0.003) { gl_FragColor = vec4(0.0); return; }
            float tc = depthT / alpha;
            vec3 col = pow(1.0 - exp(-sum / alpha * 0.42), vec3(0.4545));
            vec3 hard = pow(col, vec3(1.75)) * 1.32 + vec3(0.055, 0.065, 0.085); // тени голубовато-серые, верх белый
            col = mix(mix(hard, pow(col, vec3(1.22)) * 1.10, tk), col, night);
            if (night > 0.0) {
              vec3 deep = pow(col, vec3(1.75)) * 3.5;
              col = mix(col, mix(vec3(dot(deep, vec3(0.25, 0.60, 0.15))) * vec3(0.95, 1.0, 1.12), deep, 0.45), night);
            } // под луной макушки светлые, складки тёмные
            col -= 0.55 * max(col - 0.90, 0.0); // плёночное сжатие яркости
            alpha = min(alpha / 0.965, 1.0) * veil / alpha;
            col = mix(col, col * 1.13, day * (1.0 - tk) * smoothstep(20.0, 120.0, ro.y));
            float haze = smoothstep(4.0, air, tc) * (1.0 - 0.45 * smoothstep(8.0, 40.0, ro.y)); // сверху воздуха на пути мало
            col = mix(col, hazeAirColor(rd, uHazeSunDir) * mix(mix(0.16, 1.0, day), 1.0, tk), haze * 0.84);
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
      // Проход 1: облака считаются в уменьшенный буфер, каждый кадр со своим сдвигом внутри точки
      const march = new THREE.Mesh(geo, mat);
      march.frustumCulled = false;
      this.marchScene = new THREE.Scene();
      this.marchScene.add(march);
      this.target = new THREE.WebGLRenderTarget(4, 4, { stencilBuffer: false });
      this.target.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType); // расстояние до самого облака
      this.size = new THREE.Vector2();
      // Проход 2: новый кадр складывается с прошлыми, перенесёнными на своё место. Зерно и мерцание усредняются,
      // а сравнение с соседними точками не даёт шлейфа за движением
      const hist = () => new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false, stencilBuffer: false, type: THREE.HalfFloatType, format: THREE.RGBAFormat });
      this.hist = [hist(), hist()];
      this.flip = 0;
      this.frame = 0;
      const mixU = this.mixU = {
        uTex: { value: this.target.texture }, uDepth: { value: this.target.depthTexture }, uHist: { value: null },
        uTexel: { value: new THREE.Vector2() }, uJit: { value: new THREE.Vector2() }, uPrev: { value: new THREE.Matrix4() }, uInv: { value: new THREE.Matrix4() },
        uCam: { value: new THREE.Vector3() }, uLog: { value: 1 }, uDrift: { value: 0 }, uKeep: { value: 0 }, uCalm: { value: 1 }, uClose: { value: 0 }, uLive: { value: 0 }
      };
      const vert = `
          varying vec2 vUv;
          void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
      const mixMat = new THREE.ShaderMaterial({
        uniforms: mixU, vertexShader: vert, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
        fragmentShader: `
          precision highp float;
          uniform sampler2D uTex, uDepth, uHist;
          uniform vec2 uTexel, uJit;
          uniform mat4 uPrev, uInv;
          uniform vec3 uCam;
          uniform float uLog, uDrift, uKeep, uCalm, uClose, uLive;
          varying vec2 vUv;
          void main() {
            vec2 at = vUv - uJit * uTexel; // точка буфера, где в этом кадре посчитано это место
            vec4 now = texture2D(uTex, at), m1 = vec4(0.0), m2 = vec4(0.0);
            float z = 1.0;
            for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
              vec2 o = at + uTexel * vec2(i, j);
              vec4 c = texture2D(uTex, o);
              m1 += c; m2 += c * c;
              z = min(z, texture2D(uDepth, o).x);
            }
            m1 /= 9.0;
            vec4 sd = sqrt(max(m2 / 9.0 - m1 * m1, 0.0));
            vec4 soft = mix(now, m1, 0.6);
            now = mix(now, m1, uClose); // вплотную к облаку края мягкие: соседние точки усредняются, зерна нет
            gl_FragColor = soft;
            if (uKeep <= 0.0) return;
            // где это облако было на прошлом кадре
            float w = z >= 0.9999 ? 4000.0 : exp2(z / uLog) - 1.0;
            vec4 ray = uInv * vec4(vUv * 2.0 - 1.0, 0.0, 1.0);
            vec4 prev = uPrev * vec4(uCam + ray.xyz * w - vec3(uDrift, 0.0, 0.0), 1.0);
            vec2 uv = prev.xy / prev.w * 0.5 + 0.5;
            if (prev.w <= 0.0 || uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return;
            float mv = length((uv - vUv) / uTexel), g = mix(2.6, 1.35, smoothstep(0.3, 3.0, mv)); // на стоящей картинке верим прошлому больше
            vec4 old = clamp(texture2D(uHist, uv), m1 - sd * g - 0.004, m1 + sd * g + 0.004);
            vec2 f = fract(at / uTexel) - 0.5; // чем ближе посчитанная точка, тем больше ей веры
            float k = (0.05 + 0.13 * exp(-dot(f, f) * 9.0)) * mix(uCalm, 1.0, smoothstep(0.2, 2.0, mv));
            k = max(k, min(mv * 0.012, 0.12));
            float jump = smoothstep(10.0, 60.0, mv); // резкий поворот: прошлое уже не годится, берём сглаженное новое
            gl_FragColor = mix(old, mix(now, soft, jump), max(max(k, jump * 0.6), uLive));
          }`
      });
      const mixer = new THREE.Mesh(geo, mixMat);
      mixer.frustumCulled = false;
      this.mixScene = new THREE.Scene();
      this.mixScene.add(mixer);
      // Проход 3: готовая картинка ложится на кадр с настоящим расстоянием до облака — что перед ним, видно, что за ним, скрыто
      const frag = (body) => `
          precision highp float;
          uniform sampler2D uTex, uDepth;
          uniform vec2 uTexel;
          varying vec2 vUv;
          void main() {
            vec4 c = texture2D(uTex, vUv);
            ${body}
            // самая близкая из соседних глубин: иначе мягкий край обрезается ступеньками
            float z = 1.0;
            for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) z = min(z, texture2D(uDepth, vUv + uTexel * vec2(i, j)).x);
            gl_FragDepthEXT = z;
          }`;
      const uni = { uTex: { value: null }, uDepth: { value: this.target.depthTexture }, uTexel: { value: new THREE.Vector2() }, uShow: { value: 0 } };
      const base = { uniforms: uni, vertexShader: vert, transparent: true, depthTest: true, side: THREE.DoubleSide, extensions: { fragDepth: true } };
      const out = new THREE.ShaderMaterial({
        ...base,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        fragmentShader: 'uniform float uShow;\n' + frag('if (c.a * uShow < 0.004) discard; gl_FragColor = c * uShow;')
      });
      this.show = this.uniforms.uShow = uni.uShow;
      // Только глубина и только у плотных мест: шлейф или клуб за облаком не рисуется поверх него
      const solid = new THREE.Mesh(geo, new THREE.ShaderMaterial({
        ...base,
        depthWrite: true,
        colorWrite: false,
        fragmentShader: 'uniform float uShow;\n' + frag('if (c.a * uShow < 0.8) discard; gl_FragColor = c;')
      }));
      solid.frustumCulled = false;
      solid.renderOrder = 15.25;
      this.mesh = new THREE.Mesh(geo, out);
      this.mesh.name = 'clouds2';
      this.mesh.frustumCulled = false;
      this.mesh.renderOrder = 15.2; // после карты и теней, до шлейфов (19), гало и вспышек
      const lastVP = new THREE.Matrix4(), vp = new THREE.Matrix4(), rot = new THREE.Matrix4();
      let lastDrift = 0, lastMood = -9, calm = 0;
      // первые проходы идут прямо перед выводом, с той же камерой — облака не отстают от неё ни на кадр
      this.mesh.onBeforeRender = (renderer, sc, camera) => {
        if (!this.on) return;
        const prev = renderer.getRenderTarget();
        renderer.getDrawingBufferSize(this.size);
        // внутри слоя и рядом луч идёт по облаку дольше, а картинка мягче: точек нужно меньше
        const cy = camera.matrixWorld.elements[13], was = this.close;
        this.close = was ? cy > BASE - 0.25 && cy < TOP + 0.20 : cy > BASE - 0.15 && cy < TOP + 0.10;
        const part = Math.min(0.5, Math.sqrt((this.points * (this.close ? 0.55 : 1)) / (this.size.x * this.size.y)));
        const w = Math.max(4, Math.round(this.size.x * part)), h = Math.max(4, Math.round(this.size.y * part));
        let keep = 1;
        if (this.target.width !== w || this.target.height !== h) this.target.setSize(w, h);
        if (this.hist[0].width !== this.size.x || this.hist[0].height !== this.size.y) {
          for (const t of this.hist) t.setSize(this.size.x, this.size.y);
          keep = 0;
        }
        const fr = (this.frame = (this.frame + 1) % 1024), hal = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
        const U = this.uniforms, jx = hal((fr % 16) + 1, 2) - 0.5, jy = hal((fr % 16) + 1, 3) - 0.5;
        uni.uTexel.value.set(1 / w, 1 / h);
        U.uJit.value.set((jx * 2) / w, (jy * 2) / h);
        U.uFrame.value = fr;
        U.uPix.value = 2 / (camera.projectionMatrix.elements[5] * h);
        renderer.setRenderTarget(this.target);
        renderer.render(this.marchScene, camera);
        // сложение с прошлыми кадрами
        vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        const mood = U.uHazeSunDir.value.y;
        if (this.stale || Math.abs(mood - lastMood) > 0.2) keep = 0;
        this.stale = false;
        lastMood = mood;
        const E = camera.projectionMatrix.elements;
        // луч через точку экрана при глубине 1: поворот камеры без её места
        mixU.uInv.value.set(1 / E[0], 0, 0, E[8] / E[0], 0, 1 / E[5], 0, E[9] / E[5], 0, 0, 0, -1, 0, 0, 0, 1);
        mixU.uInv.value.premultiply(rot.extractRotation(camera.matrixWorld));
        mixU.uCam.value.setFromMatrixPosition(camera.matrixWorld);
        mixU.uLog.value = 1 / Math.log2(camera.far + 1);
        mixU.uTexel.value.set(1 / w, 1 / h);
        mixU.uJit.value.set(jx, jy);
        mixU.uDrift.value = (U.uCloudTime.value - lastDrift) * 0.004;
        lastDrift = U.uCloudTime.value;
        // чем дольше камера стоит, тем дольше копится картинка
        let shift = 0;
        for (let i = 0; i < 16; i++) shift = Math.max(shift, Math.abs(vp.elements[i] - lastVP.elements[i]));
        calm = keep && shift < 0.02 ? calm + 1 : 0;
        mixU.uCalm.value = Math.max(0.4, 1 - calm * 0.02);
        mixU.uPrev.value.copy(lastVP);
        mixU.uKeep.value = keep;
        mixU.uLive.value = this.live; // во время вспышки картинка обновляется сразу
        mixU.uClose.value = this.close ? 0.85 : 0.15;
        mixU.uHist.value = this.hist[this.flip].texture;
        this.flip = 1 - this.flip;
        renderer.setRenderTarget(this.hist[this.flip]);
        renderer.render(this.mixScene, camera);
        lastVP.copy(vp);
        uni.uTex.value = this.hist[this.flip].texture;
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
          uniform float uCloudTime, uPix, uCover;
          precision highp sampler3D;
          uniform float uShow;
          uniform sampler3D uShape;
          ${dryGLSL}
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
            vec4 m = textureLod(uMap, g / ${MAP.toFixed(1)}, lod);
            float w = weather(g), f = m.r - 0.35 - absent(w) + thick(w);
            float s = smoothstep(-0.04, 0.12, f) * mix(0.50, 0.30, smoothstep(4.0, 40.0, cameraPosition.y)) * smoothstep(0.02, 0.25, uHazeSunDir.y);
            s *= smoothstep(0.6, 2.0, cameraPosition.y) * smoothstep(-0.02, -0.12, rd.y + hazeHorizon(max(cameraPosition.y, 0.0) * 4.0));
            s *= uShow;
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

    // renderer, camera — чтобы подготовить слой; dark — ночь 0…1; fires и bursts — что светит на облака в темноте
    update(simDt, dt, cover, visible, renderer, camera, dark, fires, bursts) {
      const want = visible && cover > 0;
      if (want && this.stage < 28) this._prepare(renderer, camera, cover);
      else if (want) this.bake.step(renderer, Math.round(cover * 20) / 20);
      this.on = this.stage === 28 && (want || this.show.value > 0);
      this.show.value = this.on ? Math.min(1, Math.max(0, this.show.value + (want ? dt : -dt) / 0.6)) : 0; // появляются и тают плавно
      if (!this.show.value && !want) this.stale = true;
      this.mesh.visible = this.on;
      // только время симуляции: на паузе simDt = 0; на ускорениях не быстрее 4×, чтобы облака не неслись
      this.uniforms.uCloudTime.value += Math.min(simDt, dt * 4);
      this.uniforms.uCover.value = cover;
      if (!this.on) return;
      // четыре самых ярких огня: вспышки перехватов и двигатели рядом с облаками
      const F = this.uniforms.uFlash.value;
      let n = 0;
      this.live = 0;
      for (let i = 0; i < 4; i++) F[i].w = 0;
      if (dark < 0.02) return;
      for (let i = bursts.length - 1; i >= 0 && n < 2; i--) {
        const b = bursts[i], p = b.group.position, w = 1.6 * Math.exp(-b.age / 0.22) * dark;
        if (w > 0.01 && p.y > 0.2 && p.y < 3.5) { F[n++].set(p.x, p.y, p.z, w); this.live = 0.45; }
      }
      for (let i = 0; i < fires.length && n < 4; i++) {
        const f = fires[i];
        if (f.y > 0.35) F[n++].set(f.x, f.y, f.z, 0.10 * f.k * dark);
      }
    }

    // Первое включение: шейдеры собираются в стороне, шум и карта считаются частями, игра тем временем идёт без рывка
    _prepare(renderer, camera, cover) {
      if (!renderer.capabilities.isWebGL2) return;
      if (this.stage === 0) {
        if (!this.waiting) {
          const all = (fn) => { for (const s of [this.noise.scene, this.bake.scene, this.bake.wxScene, this.marchScene, this.mixScene]) s.traverse(fn); };
          const prev = renderer.getRenderTarget();
          renderer.setRenderTarget(this.target);
          this.waiting = renderer.shaderWarm ? renderer.shaderWarm.add(this.marchScene, camera, all) : () => true;
          renderer.setRenderTarget(prev);
        }
        if (this.waiting()) this.stage = 1;
      } else if (this.stage < 27) this.noise.part(renderer, this.stage++ - 1);
      else if (this.bake.step(renderer, Math.round(cover * 20) / 20)) this.stage = 28;
    }

    // Новая симуляция: облака остаются на своих местах, забывается только накопленная картинка
    reset() {
      this.stale = true;
    }
  }

  window.Clouds2 = Clouds2;
})();
