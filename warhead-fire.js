// Огонь входа в атмосферу у боевых частей «Гадр» и «Шахаб-3»: оболочка у носа, хвост, искры, свечение.
// Размеры — в метрах, от расстояния до камеры не растут. Штатный след движка (плазма и дым) остаётся позади огня.
// Движок не правится: методы дополняются здесь, поэтому файл подключается после engine3d.js и до app.js
(function () {
  'use strict';
  const Engine = window.DefenseEngine3D;
  if (!Engine) return;

  const CFG = {
    heat: [[72, 0], [55, 0.14], [38, 0.45], [22, 1], [6, 1], [0, 0.9]], // [высота, км; сила горения]
    speedKmS: [0.9, 1.5], // медленнее первого значения не горит, быстрее второго горит в полную силу
    models: { ballistic: { k: 1, nose: 0.00078 }, ghadr: { k: 1.45, nose: 0.00115 } } // размер и вынос носа вперёд от центра модели, единицы сцены
  };
  window.WARHEAD_FIRE_CONFIG = CFG;

  const KM = () => window.KM_TO_UNITS;
  const smooth = (x) => { const k = Math.max(0, Math.min(1, x)); return k * k * (3 - 2 * k); };
  // Таблица [высота, значение] по убыванию высоты
  const at = (table, alt) => {
    if (alt >= table[0][0]) return table[0][1];
    for (let i = 1; i < table.length; i++) {
      const [a1, v1] = table[i], [a0, v0] = table[i - 1];
      if (alt >= a1) return v1 + ((v0 - v1) * (alt - a1)) / (a0 - a1);
    }
    return table[table.length - 1][1];
  };

  const FIRE_VERT = `
    #include <common>
    #include <logdepthbuf_pars_vertex>
    uniform vec3 uAxis, uSide; uniform vec2 uSize; uniform float uLead;
    varying vec2 vP;
    void main() {
      vP = vec2(uv.x, uv.y * 2.0 - 1.0); // x: 0 — перед носом, 1 — конец хвоста
      vec3 p = -uAxis * (uv.x * uSize.x - uLead) + uSide * vP.y * uSize.y;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      #include <logdepthbuf_vertex>
    }`;
  const NOISE = `
    float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
    float fbm(vec2 p) { return vn(p) * 0.52 + vn(p * 2.03 + 7.1) * 0.27 + vn(p * 4.1 + 3.7) * 0.14 + vn(p * 8.3) * 0.07; }
    vec3 fireColor(float h) { return vec3(1.0, 0.24, 0.07) * smoothstep(0.0, 0.3, h) + vec3(0.0, 0.42, 0.13) * smoothstep(0.15, 0.75, h) + vec3(0.0, 0.30, 0.60) * smoothstep(0.55, 1.2, h); }`;
  const SHEATH_FRAG = `
    #include <logdepthbuf_pars_fragment>
    uniform float uHeat, uFlow; uniform vec2 uSizeM; uniform float uLeadM;
    varying vec2 vP;
    ${NOISE}
    void main() {
      #include <logdepthbuf_fragment>
      float x = vP.x * uSizeM.x, y = vP.y * uSizeM.y; // метры; x от края перед носом
      float s = x - uLeadM * 0.55;                      // расстояние от ударной волны перед носом
      if (s < 0.0) discard;
      // струи вытянуты вдоль потока: длинные пряди, а не клочья
      float n = fbm(vec2(s * 0.07 - uFlow * 7.0, y * 1.5 + 11.0));
      float n2 = fbm(vec2(s * 0.035 - uFlow * 2.6, y * 0.25 + 41.0));
      y += (n2 - 0.5) * 1.1 * smoothstep(6.0, 34.0, s);
      float w = 0.86 * sqrt(s) * (1.0 - 0.45 * smoothstep(6.0, 26.0, s)) + 0.018 * s; // оболочка обтекает конус и сходится в след
      float r = abs(y) / max(w, 0.05);
      float soft = exp(-r * r * mix(1.1, 1.9, smoothstep(3.0, 14.0, s)));
      float strands = mix(1.0, 0.45 + 1.1 * n, smoothstep(1.0, 7.0, s));
      float rim = exp(-pow((r - 0.84) / 0.24, 2.0)) * exp(-s / 3.2);          // светящаяся кромка ударной волны
      float cap = exp(-s / 0.8) * (1.0 - smoothstep(0.4, 1.2, r));             // самое горячее — перед носом
      float along = exp(-s / (10.0 + 12.0 * uHeat));
      float wake = smoothstep(4.0, 7.5, s);                                     // за корпусом газ смыкается и светится ярче
      float h = soft * strands * along * mix(0.35 + 1.1 * smoothstep(0.1, 0.55, uHeat), 1.35, wake) + rim * 0.5 + cap * 1.1;
      h *= mix(0.45 + 0.75 * uHeat, 1.2, smoothstep(0.12, 0.6, uHeat));
      float a = smoothstep(0.0, 0.62, h) * smoothstep(0.0, 0.5, uHeat) * (1.0 - smoothstep(0.7, 1.0, vP.x)) * (1.0 - smoothstep(0.8, 1.0, abs(vP.y)));
      gl_FragColor = vec4(fireColor(0.22 + h) * a, a * mix(0.72, 0.96, smoothstep(0.0, 0.5, uHeat))); // пламя закрывает небо за собой: иначе на голубом оно розовеет
    }`;
  const TAIL_FRAG = `
    #include <logdepthbuf_pars_fragment>
    uniform float uHeat, uFlow, uDim;
    varying vec2 vP;
    ${NOISE}
    void main() {
      #include <logdepthbuf_fragment>
      float r = abs(vP.y), u = vP.x;
      float w = 0.26 + 0.40 * sqrt(u);
      float core = exp(-pow(r / w, 2.0) * 3.2);
      float br = 0.72 + 0.56 * vn(vec2(u * 26.0 - uFlow * 6.0, 3.0));
      float h = core * pow(1.0 - u, 2.1) * br;
      float a = smoothstep(0.0, 0.7, h) * uHeat * uDim;
      gl_FragColor = vec4(fireColor(0.1 + h) * a, a * 0.7);
    }`;
  const EMBER_VERT = `
    #include <common>
    #include <logdepthbuf_pars_vertex>
    attribute vec4 aS; uniform vec3 uAxis, uSide, uUp; uniform float uFlow, uHeat, uPx, uM;
    varying float vA;
    void main() {
      float life = 0.35 + 0.65 * aS.x, k = fract(uFlow * (0.55 / life) + aS.y);
      float back = (3.0 + 85.0 * life * k * k + 14.0 * k) * uM, a = aS.z * 6.283, out1 = (0.55 + 4.2 * k * aS.w) * uM;
      vec4 mv = modelViewMatrix * vec4(-uAxis * back + (uSide * cos(a) + uUp * sin(a)) * out1, 1.0);
      gl_Position = projectionMatrix * mv;
      #include <logdepthbuf_vertex>
      gl_PointSize = clamp((0.10 + 0.22 * aS.w * aS.w) * uM * uPx / max(-mv.z, 1e-6), 0.0, 14.0);
      vA = uHeat * uHeat * (1.0 - k) * smoothstep(0.0, 0.06, k) * step(0.35, uHeat);
    }`;
  const EMBER_FRAG = `
    #include <logdepthbuf_pars_fragment>
    varying float vA;
    void main() {
      #include <logdepthbuf_fragment>
      float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(vec3(1.0, 0.62, 0.24) * vA * (1.0 - smoothstep(0.25, 1.0, d)), 0.0);
    }`;

  class WarheadFire {
    // k — размер боевой части относительно «Шахаб-3»
    constructor(e, k) {
      const T = THREE;
      this.scene = e.scene;
      this.M = (KM() / 1000) * k;
      this.group = new T.Group();
      this.shared = { uAxis: { value: new T.Vector3() }, uSide: { value: new T.Vector3() }, uUp: { value: new T.Vector3() }, uHeat: { value: 0 }, uFlow: { value: 0 } };
      const mat = (vertexShader, fragmentShader, extra) => new T.ShaderMaterial({ uniforms: { ...this.shared, ...extra }, vertexShader, fragmentShader, transparent: true, depthWrite: false, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor, side: T.DoubleSide });
      const add = (mesh, order) => { mesh.frustumCulled = false; mesh.renderOrder = order; this.group.add(mesh); return mesh; };
      const quad = () => new T.PlaneGeometry(1, 1);
      this.tail = add(new T.Mesh(quad(), mat(FIRE_VERT, TAIL_FRAG, { uSize: { value: new T.Vector2() }, uLead: { value: 0 }, uDim: { value: 1 } })), 22);
      this.sheath = add(new T.Mesh(quad(), mat(FIRE_VERT, SHEATH_FRAG, { uSize: { value: new T.Vector2() }, uLead: { value: 0 }, uSizeM: { value: new T.Vector2(80, 9) }, uLeadM: { value: 1.6 } })), 23);
      const n = 110, seeds = new Float32Array(n * 4).map(() => Math.random()), eg = new T.BufferGeometry();
      eg.setAttribute('position', new T.BufferAttribute(new Float32Array(n * 3), 3));
      eg.setAttribute('aS', new T.BufferAttribute(seeds, 4));
      this.embers = add(new T.Points(eg, mat(EMBER_VERT, EMBER_FRAG, { uPx: { value: 1 }, uM: { value: this.M } })), 24);
      this.glow = add(new T.Sprite(new T.SpriteMaterial({ map: e.glowTex, color: 0xffb066, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false })), 22);
      this.group.renderOrder = 21; // модель ракеты — группа с порядком 20: огонь рисуется после неё
      this.group.visible = false;
      this.scene.add(this.group);
    }

    // nose — точка носа, axis — направление полёта
    update(e, nose, axis, heat, simDt) {
      this.group.visible = heat > 0.004;
      if (!this.group.visible) return;
      const S = this.shared, M = this.M, cam = e.camera, d = cam.position.distanceTo(nose);
      // плоскость огня чуть ближе к камере, чем корпус: огонь закрывает боевую часть, а не прячется за ней
      this.group.position.copy(cam.position).sub(nose).setLength(Math.min(2.2 * M, d * 0.5)).add(nose);
      S.uAxis.value.copy(axis);
      S.uSide.value.copy(cam.position).sub(nose).cross(axis);
      if (S.uSide.value.lengthSq() < 1e-16) S.uSide.value.set(1, 0, 0);
      S.uSide.value.normalize();
      S.uUp.value.crossVectors(axis, S.uSide.value).normalize();
      S.uHeat.value = heat;
      S.uFlow.value = (S.uFlow.value + simDt) % 1000;
      const px = e.canvas.height / (2 * Math.tan((cam.fov * Math.PI) / 360)); // пикселей на единицу угла
      const dot = d / px; // сколько единиц сцены в одном пикселе на этом расстоянии
      const seen = 1 - smooth((d / KM() - 40) / 60); // дальше 40 км тает, к 100 км не видно
      const sh = this.sheath.material.uniforms;
      sh.uSize.value.set(sh.uSizeM.value.x * M, sh.uSizeM.value.y * M);
      sh.uLead.value = sh.uLeadM.value * M;
      this.sheath.visible = this.embers.visible = d < 3000 * M;
      const tl = this.tail.material.uniforms;
      // Размеры в метрах и от расстояния не растут. Меньше пикселя линия рвётся, поэтому там она держит ширину, но тускнеет
      const wide = Math.max(2.6 * M, 1.1 * dot);
      tl.uSize.value.set(420 * heat * M, wide);
      tl.uLead.value = -2 * M;
      tl.uDim.value = Math.sqrt((2.6 * M) / wide) * seen;
      this.embers.material.uniforms.uPx.value = px;
      const real = 7 * M, g = Math.max(real, 5 * dot) * (0.75 + 0.25 * heat) * (0.95 + 0.05 * Math.sin(S.uFlow.value * 47));
      this.glow.scale.set(g, g, 1);
      this.glow.material.opacity = 0.5 * heat * Math.pow(real / Math.max(real, 5 * dot), 0.25) * seen;
    }

    hide() { this.group.visible = false; }

    dispose() {
      this.scene.remove(this.group);
      for (const m of [this.tail, this.sheath, this.embers]) m.geometry.dispose();
      for (const m of this.group.children) m.material.dispose(); // геометрия спрайта и текстура свечения общие
    }
  }

  // ── Подключение к движку: огонь живёт вместе со штатным следом входа ──
  const base = {};
  const wrap = (name, fn) => { base[name] = Engine.prototype[name]; Engine.prototype[name] = fn; };
  const axis = new THREE.Vector3(), nose = new THREE.Vector3();

  wrap('_createReentryWake', function (modelType) {
    const wake = base._createReentryWake.call(this, modelType);
    wake.fire = new WarheadFire(this, CFG.models[modelType].k);
    if (!this._warheadFireWarm) { // шейдеры собираются при пуске и остаются в памяти, а не собираются в миг входа
      this._warheadFireWarm = new WarheadFire(this, 1);
      this.renderer.compile(this.scene, this.camera);
    }
    return wake;
  });
  wrap('_disposeReentryWake', function (wake, fadeOut) {
    if (wake && wake.fire) { wake.fire.dispose(); wake.fire = null; }
    base._disposeReentryWake.call(this, wake, fadeOut);
  });
  wrap('_update', function (dt) {
    base._update.call(this, dt); // камера этого кадра уже поставлена
    const simDt = dt * (this.timeScale === 0 ? 0 : this.currentEffectiveScale || 0);
    for (const th of this.threats) {
      const fire = th.reentryWake && th.reentryWake.fire;
      if (!fire) continue;
      const v = CFG.speedKmS;
      const heat = th.alive && th.currentPos && th.t > 0.5 ? at(CFG.heat, th.currentPos.y / KM()) * smooth(((th.currentSpeedKmS || 0) - v[0]) / (v[1] - v[0])) : 0;
      if (heat <= 0.004) { fire.hide(); continue; }
      const t1 = Math.min(1, th.t + 0.00015);
      axis.copy(this._threatPosAt(th, t1)).sub(this._threatPosAt(th, t1 - 0.0003)).normalize();
      nose.copy(th.mesh.position).addScaledVector(axis, CFG.models[th.modelType].nose);
      fire.update(this, nose, axis, heat, simDt);
      th.reentryWake.glowSprite.visible = false; // штатное пятно у носа в несколько раз шире самой боевой части
    }
  });
})();
