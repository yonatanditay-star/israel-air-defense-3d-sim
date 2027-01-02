// Свет боевых частей и ступеней при входе в атмосферу, как он виден издалека ночью: яркая голова с мягким ореолом и слабый хвост.
// Яркость не подобрана «на глаз» по расстоянию, а следует из силы света: мощность (высота, скорость) → освещённость у камеры
// (обратный квадрат расстояния и поглощение воздухом) → звёздная величина → размер и яркость пятна на экране.
// Корпус вблизи рисуют warhead-fire.js и stage-plasma.js; здесь только то, что меньше нескольких пикселей. Днём и в роликах Power не работает.
// Движок не правится: подключается после engine3d.js и warhead-fire.js
(function () {
  'use strict';
  const Engine = window.DefenseEngine3D;
  if (!Engine) return;

  const CFG = {
    max: 96,
    // Боевая часть: видимая мощность на высоте refKm при скорости refKmS. Газ светит тем сильнее, чем плотнее воздух и выше скорость
    // 10 кВт: в 1,7 кВт на 30 км это нижняя граница по формуле IDA D-4792 (чистый воздух, 3,7 км/с), с испарением обшивки реальный свет сильнее
    warhead: { watts: 10000, refKm: 18, refKmS: 3.7, airPow: 1.05, speedPow: 4.5, capKm: 11, color: [1.0, 0.90, 0.70], trailM: 900, nearKm: [0.35, 2.8] },
    // Ступень: крупнее и холоднее, поэтому рыжее. Газ — по силе плазмы, металл — по нагреву
    stage: { gasW: 4000, metalW: 1500, color: [1.0, 0.68, 0.38], metalColor: [1.0, 0.42, 0.13], trailM: 1100, nearKm: [0.5, 3.0] },
    mag0: 1e-8,           // Вт/м² видимого света у звезды нулевой величины
    magRange: [3.2, -9],  // от едва заметной звезды до предела яркости экрана
    extinction: 0.20,     // поглощение на одну толщу атмосферы (по вертикали)
    corePx: [0.9, 2.9], haloPx: [5, 62], haloMax: 0.80 // на экране высотой 1080
  };
  window.ENTRY_GLOW_CONFIG = CFG;

  const KM = () => window.KM_TO_UNITS;
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const ss = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const H = 7.2; // высота однородной атмосферы, км
  const rho = (km) => Math.exp(-Math.max(0, km) / H);

  const VERT = `
    #include <common>
    #include <logdepthbuf_pars_vertex>
    attribute vec4 iP, iD, iC; // место и сила 0…1; куда летит и длина хвоста; цвет и сила хвоста
    uniform vec2 uPx;          // единиц сцены в пикселе на единице глубины; пикселей экрана на один пиксель высоты 1080
    uniform vec4 uSize;        // ядро (от, до), ореол (от, до)
    uniform float uBias, uFlame; // uFlame — полуширина языка огня у горящих обломков, 0 — хвост толщиной в пиксели
    varying vec2 vQ; varying vec4 vC; varying vec3 vS;
    void main() {
      vC = iC;
      vec4 mv = viewMatrix * vec4(iP.xyz, 1.0);
      mv.xyz *= 1.0 - min(0.3, uBias / max(length(mv.xyz), 1e-6)); // на 20 м ближе к камере: сам корпус не вырезает в свете тёмное пятно
      float q = iP.w, px = uPx.x * max(-mv.z, 1e-6);
      float core = mix(uSize.x, uSize.y, q) * uPx.y, halo = mix(uSize.z, uSize.w, q * q) * uPx.y;
      float vW = 0.0; // толщина хвоста, пикселей
      if (position.z < 0.5) {
        float R = halo + core * 2.5;
        vQ = position.xy * R;
        mv.xy += position.xy * R * px;
      } else { // хвост: назад по пути, не тоньше пикселя
        vec3 back = mat3(viewMatrix) * -iD.xyz * iD.w;
        vec2 side = vec2(-back.y, back.x);
        float l = length(side);
        side = l > 1e-9 ? side / l : vec2(0.0);
        float u = position.x * 0.5 + 0.5, w = max(core * 1.5, max(1.3, min(iD.w * 0.10, uFlame) * (0.35 + 0.65 * sin(2.6 * min(1.0, u + 0.18))) / px));
        vW = w / uPx.y;
        mv.xyz += back * u;
        mv.xy += side * position.y * w * px;
        vQ = vec2(u, position.y);
      }
      vS = vec3(core, position.z < 0.5 ? halo : vW, position.z < 0.5 ? q : q + 2.0);
      gl_Position = projectionMatrix * mv;
      #include <logdepthbuf_vertex>
    }`;
  const FRAG = `
    #include <logdepthbuf_pars_fragment>
    uniform float uHalo, uNight, uFlame, uTime;
    varying vec2 vQ; varying vec4 vC; varying vec3 vS;
    void main() {
      #include <logdepthbuf_fragment>
      vec3 c;
      if (vS.z < 1.5) {
        float r = length(vQ), q = vS.z, e = 1.0 - clamp(r / (vS.y + vS.x * 2.5), 0.0, 1.0);
        float core = exp(-r * r / (vS.x * vS.x)) * mix(0.60, 1.7, smoothstep(0.0, 0.7, q)) * smoothstep(0.0, 0.06, q);
        float k = r / (vS.y * 0.19 + 0.8), halo = uHalo * pow(q, 1.2) / (1.0 + k * k) * e * e; // спад, как у рассеяния в глазу и объективе: без видимого края
        c = mix(vC.rgb, vec3(1.0, 0.97, 0.88), clamp(core * 0.6, 0.0, 0.85) * smoothstep(0.10, 0.45, vC.b)) * core + vC.rgb * vec3(1.0, 0.84, 0.66) * halo;
      } else {
        float u = vQ.x, v = vQ.y;
        c = vC.rgb * mix(vec3(1.0, 0.90, 0.76), vec3(1.0, 0.56, 0.30), smoothstep(0.0, 0.6, u)) * exp(-v * v * 4.5) * (1.0 - v * v) * exp(-u * 4.2) * (1.0 - u) * vC.a;
        if (uFlame > 0.0) c *= mix(vec3(1.0), vec3(2.6, 2.9, 2.6) * (1.0 + 1.2 * exp(-u * 9.0)), smoothstep(1.5, 6.0, vS.y)) * smoothstep(0.0, 0.05, u - 0.045 * v * v + 0.012) * 0.85 + 0.35 * sin(u * 11.0 - uTime * 23.0 + vC.g * 90.0) * sin(u * 23.0 - uTime * 37.0 + v * 2.0);
      }
      c *= uNight;
      if (c.r < 0.003) discard;
      gl_FragColor = vec4(min(c, vec3(1.0)), 0.0);
    }`;

  class EntryGlow {
    constructor(e, max = CFG.max) {
      this.max = max;
      const T = THREE, g = new T.InstancedBufferGeometry(), v = [];
      for (const z of [1, 0]) for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) v.push(x, y, z);
      g.setAttribute('position', new T.Float32BufferAttribute(v, 3));
      this.a = {};
      for (const n of ['iP', 'iD', 'iC']) g.setAttribute(n, (this.a[n] = new T.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(T.DynamicDrawUsage)));
      g.instanceCount = 0;
      this.u = { uPx: { value: new T.Vector2() }, uSize: { value: new T.Vector4(...CFG.corePx, ...CFG.haloPx) }, uHalo: { value: CFG.haloMax }, uNight: { value: 0 }, uBias: { value: 0.02 * KM() }, uFlame: { value: 0 }, uTime: { value: 0 } };
      this.mesh = new T.Mesh(g, new T.ShaderMaterial({ uniforms: this.u, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor }));
      this.mesh.frustumCulled = false;
      this.mesh.renderOrder = 22.6; // поверх хвостов и ступеней, под вспышками
      this.v = new T.Vector3();
      e.scene.add(this.mesh);
    }

    // Сила света (Вт) в точке pos → место на шкале экрана 0…1 и цвет с учётом воздуха на пути
    _add(pos, dir, watts, C, cam, near, gas = 1) { // gas — доля света от газа: хвост есть только у него, раскалённый металл просто рыжая точка
      if (this.n >= this.max || !(watts > 0) || near <= 0.002) return;
      const km = Math.max(0.02, cam.distanceTo(pos) / KM()), h0 = Math.max(0, cam.y / KM()), h1 = Math.max(0, pos.y / KM()), dh = Math.abs(h1 - h0);
      const air = (km / H) * (dh > 0.05 ? (Math.abs(rho(h0) - rho(h1)) * H) / dh : rho(h0)); // сколько вертикальных толщ атмосферы на луче
      const E = (watts / (4 * Math.PI * km * km * 1e6)) * Math.exp(-CFG.extinction * air);
      const m = -2.5 * Math.log10(E / CFG.mag0), R = CFG.magRange, q = clamp01((R[0] - m) / (R[0] - R[1])) * near;
      if (q < 0.01) return;
      const i = this.n++ * 4, red = 1 - Math.exp(-0.10 * air); // у горизонта свет желтеет, как у заходящей звезды
      const A = this.a;
      const P = A.iP.array, D = A.iD.array, L = A.iC.array;
      P[i] = pos.x; P[i + 1] = pos.y; P[i + 2] = pos.z; P[i + 3] = q;
      D[i] = dir.x; D[i + 1] = dir.y; D[i + 2] = dir.z; D[i + 3] = (C.trailM / 1000) * KM();
      const M = C.metalColor || C.color, F = C.color;
      L[i] = M[0] + (F[0] - M[0]) * gas;
      L[i + 1] = (M[1] + (F[1] - M[1]) * gas) * (1 - 0.22 * red);
      L[i + 2] = (M[2] + (F[2] - M[2]) * gas) * (1 - 0.50 * red);
      L[i + 3] = 0.75 * Math.pow(q, 0.9) * gas;
    }

    update(e, night) {
      this.n = 0;
      const c = e.camera.position, K = KM();
      if (night > 0.01) {
        const W = CFG.warhead, S = CFG.stage;
        for (const th of e.threats) {
          const fire = th.alive && th.reentryWake && th.reentryWake.fire;
          if (!fire || !fire.group.visible) continue;
          const p = fire.group.position, km = p.y / K, d = c.distanceTo(p) / K;
          const w = W.watts * Math.pow(rho(Math.max(W.capKm, km)) / rho(W.refKm), W.airPow) * Math.pow((th.currentSpeedKmS || 0) / W.refKmS, W.speedPow);
          const t = fire.shared.uFlow.value;
          this._add(p, fire.shared.uAxis.value, w * (1 + 0.06 * Math.sin(t * 31) * Math.sin(t * 47 + 1)), W, c, ss(W.nearKm[0], W.nearKm[1], d));
        }
        const fall = e.spentStages && e.spentStages.fall;
        for (const b of (fall && e.spentStages.boosters) || []) {
          const f = b.fall;
          if (!f || !(b.heat > 0.02 || f.plasma > 0.004)) continue;
          const size = f.size || 1, gas = S.gasW * fall._power(b), w = (gas + S.metalW * Math.pow(b.heat, 4)) * size * size;
          // Ступень кувыркается: к камере поворачивается то бок, то торец
          const turn = 0.8 + 0.2 * Math.sin(f.phase * 2.3) * Math.sin(f.phase * 3.7 + 1);
          this._add(b.pos, this.v.copy(b.vel).normalize(), w * turn, S, c, ss(S.nearKm[0], S.nearKm[1], c.distanceTo(b.pos) / K), gas / Math.max(gas + S.metalW * Math.pow(b.heat, 4), 1e-9));
        }
      }
      this._flush(e, night);
    }

    // Размер пикселя, сила ночи и собранный список — на видеокарту
    _flush(e, night) {
      const cam = e.camera;
      this.mesh.geometry.instanceCount = this.n;
      if (!this.n) return;
      const hpx = e.canvas.height;
      this.u.uPx.value.set((2 * Math.tan((cam.fov * Math.PI) / 360)) / hpx, hpx / 1080);
      this.u.uNight.value = night;
      for (const k in this.a) this.a[k].needsUpdate = true;
    }
  }

  window.EntryGlow = EntryGlow; // этим же светом рисуются обломки (intercept-debris.js)

  const update = Engine.prototype._update;
  Engine.prototype._update = function (dt) {
    if (!this.entryGlow) this.entryGlow = new EntryGlow(this);
    update.call(this, dt); // камера, огонь боевых частей и ступени этого кадра уже на местах
    this.entryGlow.update(this, this.dayTime ? this.dayTime.night() : 0);
  };
})();
