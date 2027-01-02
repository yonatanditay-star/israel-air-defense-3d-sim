// Огонь входа в атмосферу у боевых частей «Гадр» и «Шахаб-3»: раскалённый газ вокруг корпуса, хвост, искры, свечение.
// Размеры — в метрах, от расстояния до камеры не растут. Штатный след движка (плазма и дым) остаётся позади огня.
// Движок не правится: методы дополняются здесь, поэтому файл подключается после engine3d.js и до app.js
(function () {
  'use strict';
  const Engine = window.DefenseEngine3D;
  if (!Engine) return;

  const CFG = {
    heat: [[72, 0], [55, 0.14], [38, 0.45], [22, 1], [6, 1], [0, 0.9]], // [высота, км; сила горения]
    speedKmS: [0.9, 1.5], // медленнее первого значения не горит, быстрее второго горит в полную силу
    // k — размер дальнего штриха; tip — кончик носа на оси модели; body — обводы боевой части от кончика назад [расстояние, радиус], единицы модели
    models: {
      ballistic: { k: 1, tip: 2.58, body: [[0, 0.004], [0.92, 0.176], [1.28, 0.176]] },
      ghadr: { k: 1.45, tip: 3.34, body: [[0, 0.004], [0.2, 0.074], [0.382, 0.113], [0.704, 0.124], [1.107, 0.2232], [1.178, 0.2232]] }
    }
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
  // Светящийся газ вокруг настоящего корпуса: считается по лучу в метрах, начало — кончик носа, z — назад по потоку.
  // Скачок уплотнения у острого конуса прижат к корпусу, поэтому слой тонкий и повторяет обводы; горячее всего кончик и места, где корпус расширяется.
  const GAS_VERT = `
    #include <common>
    #include <logdepthbuf_pars_vertex>
    uniform vec3 uLo, uHi, uX, uY, uZ; uniform float uU;
    varying vec3 vP;
    void main() {
      vP = mix(uLo, uHi, position + 0.5);
      gl_Position = projectionMatrix * modelViewMatrix * vec4((uX * vP.x + uY * vP.y + uZ * vP.z) * uU, 1.0);
      #include <logdepthbuf_vertex>
    }`;
  const GAS_FRAG = `
    precision highp sampler3D;
    #include <logdepthbuf_pars_fragment>
    uniform sampler3D uVol;
    uniform vec3 uLo, uHi, uCam, uFwd; uniform vec2 uB[6]; // uB — обводы: расстояние от кончика, радиус
    uniform float uHeat, uFlow, uPix, uU;
    varying vec3 vP;
    // луч и усечённые конусы корпуса; y — наклон стенки в точке попадания
    vec2 body(vec3 ro, vec3 rd) {
      vec2 best = vec2(1e9, 0.0);
      for (int i = 0; i < 5; i++) {
        vec2 p = uB[i], q = uB[i + 1];
        float k = (q.y - p.y) / max(q.x - p.x, 1e-4), r0 = p.y + k * (ro.z - p.x), rs = k * rd.z;
        float A = dot(rd.xy, rd.xy) - rs * rs, B = dot(ro.xy, rd.xy) - r0 * rs, C = dot(ro.xy, ro.xy) - r0 * r0, h = B * B - A * C;
        if (h < 0.0 || abs(A) < 1e-7) continue;
        h = sqrt(h);
        for (int n = 0; n < 2; n++) {
          float t = (-B + (n == 0 ? -h : h)) / A, z = ro.z + rd.z * t;
          if (t > 0.0 && t < best.x && z >= p.x && z <= q.x) best = vec2(t, k);
        }
      }
      vec2 e = uB[5];
      float t = (e.x - ro.z) / rd.z; // донный срез
      if (t > 0.0 && t < best.x && length(ro.xy + rd.xy * t) < e.y) best = vec2(t, -1.0);
      return best;
    }
    vec2 wall(float z) { // радиус корпуса и наклон на расстоянии z от кончика
      for (int i = 0; i < 5; i++) if (z < uB[i + 1].x) { float k = (uB[i + 1].y - uB[i].y) / max(uB[i + 1].x - uB[i].x, 1e-4); return vec2(uB[i].y + k * max(z - uB[i].x, 0.0), k); }
      return vec2(uB[5].y, 0.0);
    }
    float hotAt(float z) { // нагрев вдоль корпуса; наклон стенки сглажен, чтобы на стыках не было резких границ
      float k = (wall(min(z + 0.45, uB[5].x)).x - wall(max(z - 0.45, 0.0)).x) / 0.9;
      return exp(-z / 0.38) * 1.3 + 0.55 * exp(-z / 1.5) + 0.13 + 1.35 * clamp(k, 0.0, 0.5);
    }
    vec3 glow(float h) { return vec3(1.0, 0.27, 0.07) + vec3(0.0, 0.40, 0.14) * smoothstep(0.1, 0.8, h) + vec3(0.0, 0.18, 0.42) * smoothstep(0.7, 1.7, h); }
    void main() {
      vec3 rd = normalize(vP - uCam), inv = 1.0 / (rd + vec3(1e-6)), q0 = (uLo - uCam) * inv, q1 = (uHi - uCam) * inv, mn = min(q0, q1), mx = max(q0, q1);
      float t = max(max(max(mn.x, mn.y), mn.z), 0.0), end = min(min(mx.x, mx.y), mx.z);
      { // лучи, проходящие мимо газа, не считаются
        float A = dot(rd.xy, rd.xy), B = dot(uCam.xy, rd.xy), C = dot(uCam.xy, uCam.xy) - uHi.x * uHi.x, h = B * B - A * C;
        if (h < 0.0) discard;
        h = sqrt(h); t = max(t, (-B - h) / max(A, 1e-7)); end = min(end, (-B + h) / max(A, 1e-7));
      }
      vec2 hit = body(uCam, rd);
      bool solid = hit.x < end;
      if (solid) end = hit.x;
      if (end <= t) discard;
      float L = uB[5].x, R = uB[5].y, seen = end, jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      vec3 acc = vec3(0.0);
      bool first = true;
      for (int i = 0; i < 72; i++) {
        vec3 p = uCam + rd * t;
        float r = length(p.xy), z = p.z, s = z - L, pix = uPix * t, st;
        vec3 e = vec3(0.0);
        if (s < 0.0) {
          vec2 w = wall(max(z, 0.0));
          float d = z < 0.0 ? length(vec2(r, z)) : max(r - w.x, 0.0);
          float th = 0.035 + 0.032 * max(z, 0.0), tw = max(th, pix);
          float h = hotAt(max(z, 0.0)), n = d < 5.0 * tw ? texture(uVol, vec3(p.xy * 0.55, z * 0.09 - uFlow * 3.1)).a : 0.5;
          float g = exp(-d / tw) + 0.10 * exp(-d / (tw * 3.5)); // слой у стенки и слабый ореол нагретого газа над ним
          e = glow(h) * g * h * (0.55 + 0.9 * n) * (th / tw) * 2.6;
          st = max(0.55 * tw, 0.55 * (d - 2.5 * tw));
        } else {
          // за дном: тёмная зона разрежения, затем горячее горло и рваный остывающий след
          float open = 1.0 - exp(-s / (5.0 * R)), wd = R * mix(1.02, 0.50, open) + 0.020 * s, ww = max(wd, pix);
          vec3 q = vec3(p.xy * 0.24, s * 0.021 - uFlow * 1.7);
          vec2 bend = (texture(uVol, vec3(0.3, 0.7, s * 0.013 - uFlow * 1.1)).ba - 0.5) * smoothstep(3.0, 40.0, s) * 1.3 * wd;
          float n = texture(uVol, q).a, m = texture(uVol, vec3(p.xy * 0.62 + 0.4, s * 0.06 - uFlow * 4.3)).a;
          float rr = length(p.xy - bend) / ww, gauss = exp(-rr * rr * 1.7);
          float shell = exp(-pow((r - R * mix(1.05, 0.55, open)) / (0.13 * R + 0.03 * s + pix), 2.0)) * exp(-s / (4.5 * R)); // слой, сорвавшийся с кромки дна
          float torn = mix(1.0, pow(smoothstep(0.30, 0.74, n * 0.55 + m * 0.45), 1.7) * 2.6, 0.35 + 0.65 * smoothstep(0.0, 11.0 * R, s));
          float neck = smoothstep(0.4 * R, 4.0 * R, s), cool = 0.75 * exp(-s / 11.0) + 0.30 * exp(-s / 48.0);
          float h = cool * gauss * neck * torn * (wd / ww);
          e = (glow(cool * 0.85) * h * 1.7 + glow(0.7) * shell * 0.55) / (0.8 + wd);
          st = max(0.34 * ww, 0.5 * (r - 2.0 * ww));
          st = max(st, 0.012 * s);
        }
        if (rd.z > 0.0 && s < 0.0) st = min(st, max(-s / rd.z, 0.0) + 0.05);
        if (rd.z < 0.0 && s > 0.0) st = min(st, max(s / -rd.z, 0.0) + 0.05);
        if (first) { t += st * jit; first = false; continue; }
        if (t > end) break;
        st = min(st, end - t + 0.004);
        acc += e * st;
        if (seen >= end && acc.r > 0.03) seen = t;
        t += st;
        if (t >= end || acc.b * uHeat > 3.0) break;
      }
      acc *= uHeat * mix(0.7, 1.35, uHeat);
      float cover = 0.0;
      if (solid) { // раскалённая обшивка: кончик светится почти добела, дальше от носа темнее; дно остаётся тёмным
        float z = uCam.z + rd.z * end, h = hit.y < 0.0 ? 0.10 : hotAt(z);
        float hs = h * smoothstep(0.02, 0.9, uHeat);
        vec3 q = uCam + rd * end;
        float ang = atan(q.y, q.x), run = texture(uVol, vec3(cos(ang) * 0.42, sin(ang) * 0.42, z * 0.05)).a, spot = texture(uVol, q * 0.35).a;
        hs *= 0.62 + 0.55 * run + 0.25 * spot; // обшивка греется неровно, полосами вдоль потока
        acc += glow(hs * 0.9) * hs * 0.75;
        cover = clamp(0.35 + hs, 0.0, 0.85) * smoothstep(0.0, 0.35, uHeat); // нагретая краска темнеет
      }
      vec3 c = 1.0 - exp(-acc);
      float a = max(c.r, max(c.g, c.b));
      a = max(a * 0.85, cover);
      if (a < 0.004) discard;
      gl_FragColor = vec4(c, a);
      gl_FragDepthEXT = log2(1.0 + max(min(seen, solid ? end - 0.12 : end) * uU * dot(rd, uFwd), 1e-7)) * logDepthBufFC * 0.5;
    }`;
  const TAIL_FRAG = `
    #include <logdepthbuf_pars_fragment>
    uniform float uHeat, uFlow, uDim, uSkip, uGasU;
    varying vec2 vP;
    ${NOISE}
    void main() {
      #include <logdepthbuf_fragment>
      float r = abs(vP.y), u = vP.x;
      float w = 0.26 + 0.40 * sqrt(u);
      float core = exp(-pow(r / w, 2.0) * 3.2);
      float br = 0.72 + 0.56 * vn(vec2(u * 26.0 - uFlow * 6.0, 3.0));
      float h = core * pow(1.0 - u, 2.1) * br;
      float a = smoothstep(0.0, 0.7, h) * uHeat * uDim * mix(1.0, smoothstep(0.35 * uGasU, uGasU, u) * 0.5, uSkip);
      gl_FragColor = vec4(fireColor(0.1 + h) * a, a * 0.7);
    }`;
  const EMBER_VERT = `
    #include <common>
    #include <logdepthbuf_pars_vertex>
    attribute vec4 aS; uniform vec3 uAxis, uSide, uUp; uniform float uFlow, uHeat, uPx, uM;
    varying float vA; varying vec2 vDir;
    void main() {
      float life = 0.35 + 0.65 * aS.x, k = fract(uFlow * (0.55 / life) + aS.y);
      float back = (6.0 + 85.0 * life * k * k + 14.0 * k) * uM, a = aS.z * 6.283, out1 = (0.45 + 2.2 * k * aS.w) * uM;
      vec4 mv = modelViewMatrix * vec4(-uAxis * back + (uSide * cos(a) + uUp * sin(a)) * out1, 1.0);
      gl_Position = projectionMatrix * mv;
      #include <logdepthbuf_vertex>
      vec4 c2 = projectionMatrix * (mv + modelViewMatrix * vec4(uAxis * uM, 0.0)); // куда на экране вытянут поток
      vec2 dir = c2.xy / max(c2.w, 1e-6) - gl_Position.xy / gl_Position.w; dir.x *= projectionMatrix[1][1] / projectionMatrix[0][0];
      vDir = length(dir) > 1e-7 ? normalize(dir) : vec2(1.0, 0.0);
      gl_PointSize = clamp((0.25 + 0.75 * aS.w * aS.w) * uM * uPx / max(-mv.z, 1e-6), 0.0, 46.0);
      vA = uHeat * uHeat * (1.0 - k) * smoothstep(0.0, 0.06, k) * step(0.35, uHeat);
    }`;
  const EMBER_FRAG = `
    #include <logdepthbuf_pars_fragment>
    varying float vA; varying vec2 vDir;
    void main() {
      #include <logdepthbuf_fragment>
      vec2 q = (gl_PointCoord - 0.5) * vec2(2.0, -2.0); float along = dot(q, vDir), d = length(vec2(along, dot(q, vec2(-vDir.y, vDir.x)) * 7.0)); gl_FragColor = vec4(vec3(1.0, 0.62, 0.24) * vA * (1.0 - smoothstep(0.1, 1.0, d)), 0.0);
    }`;

  class WarheadFire {
    // k — размер боевой части относительно «Шахаб-3»
    constructor(e, k) {
      const T = THREE;
      this.scene = e.scene;
      this.M = (KM() / 1000) * k;
      this.group = new T.Group();
      this.v = new T.Vector3();
      this.shared = { uAxis: { value: new T.Vector3() }, uSide: { value: new T.Vector3() }, uUp: { value: new T.Vector3() }, uHeat: { value: 0 }, uFlow: { value: 0 } };
      const mat = (vertexShader, fragmentShader, extra) => new T.ShaderMaterial({ uniforms: { ...this.shared, ...extra }, vertexShader, fragmentShader, transparent: true, depthWrite: false, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor, side: T.DoubleSide });
      const add = (mesh, order) => { mesh.frustumCulled = false; mesh.renderOrder = order; this.group.add(mesh); return mesh; };
      const quad = () => new T.PlaneGeometry(1, 1);
      this.tail = add(new T.Mesh(quad(), mat(FIRE_VERT, TAIL_FRAG, { uSize: { value: new T.Vector2() }, uLead: { value: 0 }, uDim: { value: 1 }, uSkip: { value: 0 }, uGasU: { value: 0.3 } })), 22);
      const vol = e.uavExplosion && e.uavExplosion.vol, v3 = () => ({ value: new T.Vector3() });
      if (vol && e.renderer.capabilities.isWebGL2) {
        const m = mat(GAS_VERT, GAS_FRAG, { uVol: vol.isTexture ? { value: vol } : vol, uLo: v3(), uHi: v3(), uCam: v3(), uFwd: v3(), uX: v3(), uY: v3(), uZ: v3(), uU: { value: KM() / 1000 }, uPix: { value: 0 }, uB: { value: Array.from({ length: 6 }, () => new T.Vector2()) } });
        m.side = T.BackSide; // камера может оказаться внутри светящегося газа
        this.gas = add(new T.Mesh(new T.BoxGeometry(1, 1, 1), m), 23);
      }
      const n = 110, seeds = new Float32Array(n * 4).map(() => Math.random()), eg = new T.BufferGeometry();
      eg.setAttribute('position', new T.BufferAttribute(new Float32Array(n * 3), 3));
      eg.setAttribute('aS', new T.BufferAttribute(seeds, 4));
      this.embers = add(new T.Points(eg, mat(EMBER_VERT, EMBER_FRAG, { uPx: { value: 1 }, uM: { value: this.M } })), 24);
      this.glow = add(new T.Sprite(new T.SpriteMaterial({ map: e.glowTex, color: 0xffb066, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false })), 22);
      this.group.renderOrder = 21; // модель ракеты — группа с порядком 20: огонь рисуется после неё
      this.group.visible = false;
      this.scene.add(this.group);
    }

    // nose — кончик носа, axis — ось корпуса вперёд, shape — обводы в метрах
    update(e, nose, axis, heat, simDt, shape) {
      this.group.visible = heat > 0.004;
      if (!this.group.visible) return;
      const S = this.shared, M = this.M, U = KM() / 1000, cam = e.camera, d = cam.position.distanceTo(nose);
      this.group.position.copy(nose);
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
      const L = shape[shape.length - 1][0];
      const near = (this.near = this.gas ? 1 - smooth((d / U - 250) / 650) : 0); // 1 — виден сам корпус и газ вокруг него, 0 — только штрих
      if (this.gas) {
        const g = this.gas.material.uniforms, Z = g.uZ.value.copy(axis).negate(), X = g.uX.value.set(0, 1, 0).cross(Z);
        this.gas.visible = near > 0.01;
        if (X.lengthSq() < 1e-4) X.set(1, 0, 0).cross(Z);
        X.normalize();
        const Y = g.uY.value.crossVectors(Z, X), c = this.v.copy(cam.position).sub(nose);
        g.uCam.value.set(c.dot(X) / U, c.dot(Y) / U, c.dot(Z) / U);
        cam.getWorldDirection(this.v);
        g.uFwd.value.set(this.v.dot(X), this.v.dot(Y), this.v.dot(Z));
        g.uB.value.forEach((b, i) => { const p = shape[Math.min(i, shape.length - 1)]; b.set(p[0] + Math.max(0, i - shape.length + 1) * 1e-3, p[1]); });
        const R = shape[shape.length - 1][1], len = 30 + 110 * heat, side = 3.2 * R + 0.045 * len;
        g.uLo.value.set(-side, -side, -1.2);
        g.uHi.value.set(side, side, L + len);
        g.uPix.value = 0.8 / px;
      }
      this.embers.visible = d < 3000 * M;
      const tl = this.tail.material.uniforms;
      // Размеры в метрах и от расстояния не растут. Меньше пикселя линия рвётся, поэтому там она держит ширину, но тускнеет
      const wide = Math.max(2.6 * M, 1.1 * dot);
      tl.uSize.value.set(420 * heat * M * (1 - 0.65 * Math.min(1, (e.dayTime ? e.dayTime.night() : 0) * 4.5)), wide); // ночью и на закате штрих короче
      tl.uLead.value = -L * U;
      tl.uDim.value = Math.sqrt((2.6 * M) / wide) * seen;
      tl.uSkip.value = near;
      tl.uGasU.value = ((30 + 110 * heat) * U) / Math.max(tl.uSize.value.x, 1e-9); // вблизи штрих начинается там, где кончается объёмный след
      this.embers.material.uniforms.uPx.value = px;
      const real = (7 - 4.5 * near) * M, g = Math.max(real, 5 * dot) * (0.75 + 0.25 * heat) * (0.95 + 0.05 * Math.sin(S.uFlow.value * 47));
      this.glow.scale.set(g, g, 1);
      this.glow.material.opacity = (0.5 - 0.38 * near) * heat * Math.pow(real / Math.max(real, 5 * dot), 0.25) * seen;
    }

    hide() { this.group.visible = false; }

    dispose() {
      this.scene.remove(this.group);
      for (const m of [this.tail, this.gas, this.embers]) if (m) m.geometry.dispose();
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
    // Заготовка огня попадает в общую сборку шейдеров при загрузке: раньше первый пуск баллистики замирал на 0,3 с
    if (!this._warheadFireWarm && !this._blastsWarm) this._warheadFireWarm = new WarheadFire(this, 1);
    base._update.call(this, dt); // камера этого кадра уже поставлена
    const simDt = dt * (this.timeScale === 0 ? 0 : this.currentEffectiveScale || 0);
    for (const th of this.threats) {
      const fire = th.reentryWake && th.reentryWake.fire;
      if (!fire) continue;
      const v = CFG.speedKmS;
      const heat = th.alive && th.currentPos && th.t > 0.5 ? at(CFG.heat, th.currentPos.y / KM()) * smooth(((th.currentSpeedKmS || 0) - v[0]) / (v[1] - v[0])) : 0;
      if (heat <= 0.004) { fire.hide(); continue; }
      const M = CFG.models[th.modelType], size = th.mesh.scale.x;
      axis.set(0, 0, 1).applyQuaternion(th.mesh.quaternion);
      nose.copy(th.mesh.position).addScaledVector(axis, (M.tip + (th.mesh.userData.warheadGroup ? th.mesh.userData.warheadGroup.position.z : 0)) * size); // после отделения боевая часть сдвинута к центру модели
      if (fire.size !== size) { fire.size = size; const k = (size / KM()) * 1000; fire.shape = M.body.map((p) => [p[0] * k, p[1] * k]); }
      fire.update(this, nose, axis, heat, simDt, fire.shape);
      // Штатные конус у носа и широкие ленты вблизи закрывали сам корпус: там светится только объёмный газ
      const fx = th.mesh.userData.reentryFX, wake = th.reentryWake;
      if (fx && fire.gas) fx.group.visible = false;
      wake.plasma.mat.opacity *= 1 - fire.near;
      wake.smoke.mat.opacity *= 1 - fire.near;
      wake.lineMat.opacity *= 1 - fire.near;
      th.reentryWake.glowSprite.visible = false; // штатное пятно у носа в несколько раз шире самой боевой части
    }
  });
})();
