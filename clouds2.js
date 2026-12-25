/*
 * «Облака 2»: объёмные кучевые облака одним проходом. Слой на высоте 3,0–6,5 км повторяет кривизну Земли.
 * Плотность считается только от координат карты и накопленного времени симуляции, поэтому облака стоят в мире,
 * а на паузе замирают. Геометрия — один треугольник на весь кадр: ни квадратов, ни отсечения по краям экрана.
 */
(function () {
  const BASE = 0.75, TOP = 1.625; // единицы мира: 1 ед. = 4 км. Низ выше самых высоких гор карты
  const SCALE = 0.6; // доля разрешения кадра, в которой считаются облака

  function makeNoise() {
    const S = 256, data = new Uint8Array(S * S * 4);
    let s = 20261225;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < S * S; i++) data[i * 4] = (rnd() * 256) | 0;
    // G — тот же шум со сдвигом (37, 17): так из плоской картинки получается объёмный шум за одно чтение
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        data[(y * S + x) * 4 + 1] = data[(((y + S - 17) % S) * S + ((x + S - 37) % S)) * 4];
        data[(y * S + x) * 4 + 3] = 255;
      }
    }
    const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  }

  // Объёмный повторяющийся шум 64³: R — «кочаны» (Перлин с ячейками Уорли), G, B, A — ячейки Уорли всё мельче.
  // Считается один раз, при первом включении слоя
  function fillShape(data) {
    const N = 64;
    let s = 77123;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const cells = [4, 8, 16, 32].map((n) => {
      const p = new Float32Array(n * n * n * 3);
      for (let i = 0; i < p.length; i++) p[i] = rnd();
      return { n, p };
    });
    const worley = (c, x, y, z) => { // x, y, z — в ячейках; 1 в центре клуба, 0 на стыке
      const n = c.n, p = c.p, ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
      let m = 9;
      for (let k = -1; k < 2; k++) for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) {
        const o = ((((iz + k + n) % n) * n + ((iy + j + n) % n)) * n + ((ix + i + n) % n)) * 3;
        const dx = ix + i + p[o] - x, dy = iy + j + p[o + 1] - y, dz = iz + k + p[o + 2] - z;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < m) m = d;
      }
      return Math.max(0, 1 - Math.sqrt(m));
    };
    const lat = [4, 8, 16].map((n) => { const v = new Float32Array(n * n * n); for (let i = 0; i < v.length; i++) v[i] = rnd(); return { n, v }; });
    const value = (l, x, y, z) => {
      const n = l.n, v = l.v, ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
      const f = (t) => t * t * t * (t * (t * 6 - 15) + 10);
      const a = f(x - ix), b = f(y - iy), c = f(z - iz);
      const g = (i, j, k) => v[(((iz + k) % n) * n + ((iy + j) % n)) * n + ((ix + i) % n)];
      const m = (p, q, t) => p + (q - p) * t;
      return m(m(m(g(0, 0, 0), g(1, 0, 0), a), m(g(0, 1, 0), g(1, 1, 0), a), b), m(m(g(0, 0, 1), g(1, 0, 1), a), m(g(0, 1, 1), g(1, 1, 1), a), b), c);
    };
    for (let z = 0, o = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, o += 4) {
      const w = cells.map((c) => worley(c, (x * c.n) / N, (y * c.n) / N, (z * c.n) / N));
      const p = lat.reduce((sum, l, i) => sum + value(l, (x * l.n) / N, (y * l.n) / N, (z * l.n) / N) * [0.55, 0.3, 0.15][i], 0);
      const wf = w[0] * 0.6 + w[1] * 0.28 + w[2] * 0.12;
      data[o] = 255 * Math.min(1, Math.max(0, (p * 0.45 + wf * 0.75 - 0.2) / 0.62));
      data[o + 1] = 255 * w[0];
      data[o + 2] = 255 * w[1];
      data[o + 3] = 255 * (w[2] * 0.65 + w[3] * 0.35);
    }
  }

  class Clouds2 {
    constructor(scene, hazeU, hazeGLSL) {
      this.uniforms = {
        uNoise: { value: makeNoise() },
        uShape: { value: null },
        uHazeSunDir: hazeU.uHazeSunDir,
        uCloudTime: { value: 0 },
        uCover: { value: 0.55 }
      };
      const shape = new THREE.DataTexture3D(new Uint8Array(64 * 64 * 64 * 4), 64, 64, 64);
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
          uniform sampler2D uNoise;
          uniform sampler3D uShape;
          uniform vec3 uHazeSunDir;
          uniform float uCloudTime, uCover;
          #ifdef USE_LOGDEPTHBUF_EXT
            uniform float logDepthBufFC;
          #endif
          varying vec3 vRd;
          ${hazeGLSL}
          const float BASE = ${BASE.toFixed(3)}, TOP = ${TOP.toFixed(3)}, R = 1592.75;

          float noise2(vec2 x) {
            vec2 p = floor(x), f = fract(x);
            f = f * f * (3.0 - 2.0 * f);
            return texture2D(uNoise, (p + f + 0.5) / 256.0).x;
          }
          // Где есть облака: крупные гряды и отдельные кучи. Два масштаба с поворотом не дают заметных повторов
          float weather(vec2 q) {
            mat2 turn = mat2(0.80, 0.60, -0.60, 0.80);
            float big = noise2(q * 0.11 + 17.3);
            float mid = noise2(turn * q * 0.55 + 5.1);
            float small = noise2(turn * turn * q * 1.35);
            float systems = noise2(turn * q * 0.027 + 41.7); // сотни километров: гряды и большие просветы
            return big * 0.24 + mid * 0.50 + small * 0.26 + (systems - 0.54) * 0.30;
          }
          float remap(float v, float a) { return clamp((v - a) / max(1.0 - a, 1e-3), 0.0, 1.0); }
          // Сколько облака в этом месте карты, 0..1
          float cover(vec2 xz) {
            vec2 g = xz * 1.7 + 3.3, gi = floor(g), gf = g - gi;
            xz += (texture2D(uNoise, (gi + gf * gf * (3.0 - 2.0 * gf) + 0.5) / 256.0).xy - 0.5) * 0.55; // изгиб: без прямых стенок по сетке шума
            return smoothstep(-0.06, 0.14, weather(xz) - (0.755 - 0.30 * uCover));
          }
          float gBill; // насколько выпукл клуб в последней точке: складки между клубами темнее
          // Плотность: w — покрытие, h — доля высоты слоя, lod — мип шума, fine — сколько мелких деталей считать
          float density(vec3 p, float h, float w, float lod, float fine) {
            if (w <= 0.0 || h <= 0.0 || h >= 1.0) return 0.0;
            // купол: чем гуще место, тем выше растёт; ни низ, ни верх слоя облако не режут — плотность там нулевая
            float rel = h / mix(0.30, 1.0, w);
            float prof = smoothstep(0.0, 0.18, h) * smoothstep(1.0, 0.55, h) * smoothstep(1.0, 0.25, rel);
            float cov = w * prof;
            if (cov < 0.10) return 0.0; // без отдельных крошек
            vec3 q = vec3(p.x - uCloudTime * 0.004, h * (TOP - BASE), p.z);
            vec4 a = textureLod(uShape, q * vec3(0.36, 0.44, 0.36), lod);
            float d = remap(a.r, 1.0 - cov);
            if (d <= 0.0 || fine <= 0.0) return min(d * 2.6, 1.0);
            // клубы «цветной капусты»: края выедаются ячейками Уорли, вблизи добавляются всё более мелкие
            vec4 b = textureLod(uShape, q * 2.5 + vec3(0.0, uCloudTime * 0.002, 0.0), lod + 0.7);
            float bill = b.g * 0.46 + b.b * 0.32 + b.a * 0.22;
            if (fine > 1.0) {
              vec4 c = textureLod(uShape, q * 7.3 + 0.37, max(lod + 2.0, 0.0) * (2.0 - fine));
              bill += (c.g * 0.45 + c.b * 0.33 + c.a * 0.22 - 0.42) * 0.62 * (fine - 1.0);
            }
            gBill = bill;
            return min(remap(d, (1.0 - bill) * 1.12 * min(fine, 1.0) * (1.0 - 0.45 * d)) * 4.2, 1.0);
          }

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
            vec3 lightDir = day > 0.02 ? sun : vec3(0.3, 0.9, 0.3);
            vec3 sunCol = mix(vec3(1.02, 0.70, 0.46), vec3(1.03, 0.995, 0.94), smoothstep(0.0, 0.35, sun.y));
            vec3 litCol = mix(vec3(0.115, 0.145, 0.22), sunCol, day);
            vec3 shadeCol = mix(vec3(0.060, 0.080, 0.135), vec3(0.45, 0.52, 0.64), day);
            float mu = dot(rd, lightDir);
            float silver = 0.22 * pow(max(mu, 0.0), 6.0) * day; // светящаяся кромка против солнца

            // Сдвиг начала луча (interleaved gradient noise): ступени шага не складываются в полосы
            float dith = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
            float cap = max((t1 - t0) / 44.0, 0.012); // прямой взгляд сквозь слой: не меньше 44 шагов
            float t = t0 + clamp(t0 * 0.005, 0.012, cap) * dith * 2.5;
            bool inside = false, relight = true;
            float tEmpty = t0, T = 1.0; // последняя пустая точка: назад дальше неё луч не ходит
            vec3 sum = vec3(0.0);
            float alpha = 0.0, depthT = 0.0, weightT = 0.0;
            for (int i = 0; i < 260; i++) {
              if (t > t1 || alpha > 0.97) break;
              float stepLen = clamp(t * 0.005, 0.012, cap); // шаг плавно растёт вдаль
              vec3 p = ro + rd * t;
              float h = (alt0 + t * (B + A * t) - BASE) / (TOP - BASE);
              float w = cover(vec2(p.x - uCloudTime * 0.004, p.z));
              float lod = clamp(log2(max(t, 1.0) * 0.045), 0.0, 3.5);
              float fine = t < 16.0 ? 2.0 - smoothstep(3.0, 16.0, t) : 1.0;
              float d = density(p, h, w, lod, fine) * smoothstep(0.02, 0.45, t); // вплотную к камере облако мягко расступается
              if (d > 0.002) {
                if (!inside) { // вошли крупным шагом: отступаем и дальше идём мелко
                  inside = true;
                  relight = true;
                  float lo = tEmpty, hi = t; // точная граница делением пополам: без ступенек и сетки
                  for (int j = 0; j < 3; j++) {
                    float m = 0.5 * (lo + hi);
                    vec3 pm = ro + rd * m;
                    if (density(pm, (alt0 + m * (B + A * m) - BASE) / (TOP - BASE), w, lod, fine) > 0.002) hi = m; else lo = m;
                  }
                  t = hi + stepLen * 0.35 * dith; // точно внутри: иначе луч топчется у края и даёт чёрную точку
                  continue;
                }
                float fold = mix(0.62, 1.10, smoothstep(0.22, 0.66, gBill));
                // самозатенение: три выборки к солнцу; в глубине облака свет переносится на соседний шаг
                if (relight || alpha < 0.25) {
                float od = density(p + lightDir * 0.05, h + lightDir.y * 0.05 / (TOP - BASE), w, lod, fine) * 0.07
                         + density(p + lightDir * 0.16, h + lightDir.y * 0.16 / (TOP - BASE), w, lod + 0.5, 0.0) * 0.14
                         + density(p + lightDir * 0.38, h + lightDir.y * 0.38 / (TOP - BASE), w, lod + 1.0, 0.0) * 0.26
                         + (1.0 - smoothstep(0.0, 0.40, h)) * w * 0.07; // под облаком всегда тень его толщи
                T = 0.66 * exp(-od * 12.0) + 0.34 * exp(-od * 1.9); // прямой свет и рассеянный внутри
                }
                relight = !relight;
                float sky = mix(0.80, 1.18, smoothstep(0.02, 0.75, h)); // низ видит землю, верх — небо
                vec3 c = shadeCol * sky * mix(1.0, fold, 0.6) + (litCol - shadeCol * 0.80) * T * fold * (1.0 + silver);
                float a = (1.0 - exp(-d * stepLen * 15.0)) * (1.0 - smoothstep(fade0, fade1, t)) * (1.0 - alpha);
                sum += c * a;
                alpha += a;
                depthT += t * a;
                weightT += a;
                t += stepLen;
              } else {
                tEmpty = t;
                t += stepLen * (inside ? 1.0 : (w <= 0.0 ? 3.6 : 2.5));
                inside = false;
              }
            }
            if (alpha < 0.004) { gl_FragColor = vec4(0.0); gl_FragDepthEXT = 1.0; return; }
            vec3 col = sum / alpha;
            float tc = depthT / weightT;
            float haze = smoothstep(4.0, fade1 * 0.75, tc) * (1.0 - 0.45 * smoothstep(8.0, 40.0, ro.y)); // сверху воздуха на пути мало
            col = mix(col, hazeAirColor(rd, uHazeSunDir) * mix(0.16, 1.0, day), haze * 0.92);
            gl_FragColor = vec4(col * alpha, alpha); // цвет уже умножен на прозрачность — так растягивается без каймы
            // карта плоская, а слой повторяет кривизну: далёкое облако не должно уходить под неё
            if (rd.y < 0.0 && ro.y > BASE) tc = min(tc, (ro.y - 0.35) / -rd.y); // не ниже 1,4 км над картой, иначе полосы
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
            gl_FragDepthEXT = texture2D(uDepth, vUv).x;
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
        if (!this.ready) { this.ready = true; fillShape(this.shape.image.data); this.shape.needsUpdate = true; }
        const prev = renderer.getRenderTarget();
        renderer.getDrawingBufferSize(this.size);
        const w = Math.max(4, Math.round(this.size.x * SCALE)), h = Math.max(4, Math.round(this.size.y * SCALE));
        if (this.target.width !== w || this.target.height !== h) this.target.setSize(w, h);
        uni.uTexel.value.set(1 / w, 1 / h);
        renderer.setRenderTarget(this.target);
        renderer.render(this.marchScene, camera);
        renderer.setRenderTarget(prev);
      };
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
