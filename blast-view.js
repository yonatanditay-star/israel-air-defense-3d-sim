// Взрывы у земли рядом с камерой и за техникой.
// 1. Вблизи объёмный дым занимает весь экран, и кадр считался до 0,2 с: картинка замирала в миг удара.
//    Чем больше места облако занимает на экране, тем мельче картинка, в которой оно считается; дым мягкий, разницы почти не видно.
//    Издалека всё рисуется прямо на экран, как раньше.
// 2. Пусковая, ракета или машина ближе облака закрывает его. Раньше проверка глубины у взрыва бывала выключена
//    (из-за грубых плиток карты), и дальний гриб дыма рисовался поверх пусковой.
(function () {
  const CFG = {
    fullShare: 0.16, // такая доля экрана считается в полном размере, дальше размер падает
    minScale: 0.3,
    fullShareAir: 0.3, minScaleAir: 0.42, // то же для дыма перехвата в воздухе
    stepsNear: 48, // проб вдоль луча, когда облако во весь экран
    padSmokeSec: 40 // столько стартовый дым считается густым
  };
  const FRAG = `
    uniform sampler2D uLow;
    uniform vec4 uLowR; // экран, пикс. -> доля текстуры (xy); правый верхний край занятой части (zw)
    #include <common>
    #include <logdepthbuf_pars_fragment>
    void main() {
      #include <logdepthbuf_fragment>
      vec4 c = texture2D(uLow, min(gl_FragCoord.xy * uLowR.xy, uLowR.zw));
      if (c.a < 0.004) discard;
      gl_FragColor = c;
    }`;

  class BlastView {
    constructor(engine) {
      this.e = engine;
      const r = engine.renderer;
      this.draw = r.render.bind(r);
      this.pool = [];
      this.size = new THREE.Vector2();
      this.oldClear = new THREE.Color();
      this.fwd = new THREE.Vector3();
      this.c = new THREE.Vector3();
      this.d = new THREE.Vector3();
      this.v = new THREE.Vector3();
      this.box = new THREE.Box3();
      this.b1 = new THREE.Box3();
      this.sph = new WeakMap(); // модель -> её габарит: центр относительно начала и радиус при масштабе 1
      this.near = [];
      for (let i = 0; i < 3; i++) this._target(i);
      if (engine.atmoPool && engine.atmoPool[0]) this._lowCloud(engine.atmoPool[0]); // шейдер собирается вместе с остальными при загрузке
      // заготовки сразу, чтобы первые взрывы их не ждали
    }

    _mods() {
      const e = this.e;
      return [e.uavExplosion, e.cruiseExplosion, e.gradExplosion, e.ghadrExplosion, e.ballisticExplosion, e.stageImpact];
    }

    _target(i) {
      this.e.renderer.getDrawingBufferSize(this.size);
      const w = Math.max(1, Math.ceil(this.size.x * 0.75)), h = Math.max(1, Math.ceil(this.size.y * 0.75));
      let t = this.pool[i];
      if (!t) {
        t = this.pool[i] = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false, stencilBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
        t.texture.generateMipmaps = false;
        t.texture.encoding = this.e.renderer.outputEncoding; // тот же ключ шейдера, что у кадра: ничего не собирается заново
      } else if (t.width !== w || t.height !== h) t.setSize(w, h);
      return t;
    }

    // габарит модели шаром; считается один раз
    _sphere(o) {
      let s = this.sph.get(o);
      const k = o.scale.x || 1;
      if (!s) {
        const b = this.box.makeEmpty();
        o.updateMatrixWorld(true);
        o.traverse((m) => {
          if (!m.isMesh || m.isInstancedMesh || !m.geometry || m.geometry.isInstancedBufferGeometry || !m.material || m.material.isShaderMaterial || m.material.blending === THREE.AdditiveBlending || /^(Plane|Circle|Ring)/.test(m.geometry.type)) return;
          if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
          b.union(this.b1.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld));
        });
        if (b.isEmpty()) return null;
        o.getWorldPosition(this.v);
        s = { c: b.getCenter(new THREE.Vector3()).sub(this.v).divideScalar(k), r: b.getSize(this.d).length() / 2 / k };
        this.sph.set(o, s);
      }
      return s;
    }

    // всё, что может стоять или лететь перед облаком
    _models() {
      const e = this.e, L = this.near, cam = e.camera.position;
      L.length = 0;
      const add = (o) => {
        if (!o || !o.visible || !o.parent) return;
        const s = this._sphere(o);
        if (!s) return;
        const k = o.scale.x || 1, p = o.getWorldPosition(new THREE.Vector3()).addScaledVector(s.c, k), r = s.r * k, d = p.distanceTo(cam);
        if (r / Math.max(d, 1e-9) > 0.0008) L.push({ p, r, d }); // меньше точки на экране не в счёт
      };
      for (const id in e.batteryObjects) {
        const w = e.batteryObjects[id];
        if (w && w.visible) for (const c of w.children) if (c.isGroup) add(c); // сама установка, без площадки под ней
      }
      for (const set of [e.padLaunchers, e.shahabLaunchers]) for (const k in set || {}) for (const l of set[k] || []) add(l && l.root);
      for (const l of e.mlrsLaunchers || []) add(l && l.root);
      for (const t of e.threats) add(t.mesh);
      for (const i of e.interceptors) add(i.mesh);
      return L;
    }

    // дальний край ближайших моделей, которые на экране пересекаются с облаком; 0 — перед облаком пусто
    _front(c, R, D, flat = false) {
      const cam = this.e.camera.position, dir = this.d.copy(c).sub(cam).divideScalar(D), wide = Math.asin(Math.min(1, R / D));
      let far = 0;
      for (const m of this.near) {
        // за облаком или в нём самом; тень и отсвет лежат на земле, их закрывает и техника, стоящая внутри пятна
        if (flat ? m.d >= D + R : m.d >= D || m.p.distanceTo(c) < R * 0.8 + m.r) continue;
        const a = m.d <= m.r ? 0 : this.v.copy(m.p).sub(cam).angleTo(dir);
        if (a < wide + Math.asin(Math.min(1, m.r / m.d)) && m.d + m.r > far) far = m.d + m.r;
      }
      return flat ? far : Math.min(far, D);
    }

    // заранее, пока игрок смотрит на карту: шейдеры мелкой картинки и габариты моделей, чтобы их не ждал первый взрыв
    warm() {
      const e = this.e, r = e.renderer, was = r.getRenderTarget(), t = this._target(0);
      try {
        for (const x of this.pool) { r.setRenderTarget(x); r.clear(); }
        t.viewport.set(0, 0, 1, 1);
        r.setRenderTarget(t);
        for (const m of this._mods()) if (m && m.slots[0].low) { const o = m.slots[0].smoke, v = o.visible; o.visible = true; this.draw(o, e.camera); o.visible = v; }
        this._models();
      } finally { r.setRenderTarget(was); }
    }

    // дым перехвата в воздухе: тот же приём, когда камера рядом с клубом; ролики не трогаем
    _lowCloud(a) {
      const m = a.cloud.material;
      a.low = new THREE.Mesh(a.cloud.geometry, new THREE.ShaderMaterial({
        uniforms: Object.assign({}, a.cu, { uLow: { value: null }, uLowR: { value: new THREE.Vector4() } }), vertexShader: m.vertexShader, fragmentShader: FRAG,
        transparent: true, depthTest: m.depthTest, depthWrite: false, side: m.side, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor
      }));
      a.low.frustumCulled = a.cloud.frustumCulled;
      a.low.visible = false;
      a.cloud.parent.add(a.low);
    }

    _intercepts(first) {
      const e = this.e, cam = e.camera, list = [];
      const film = e.powerRunning || e.trailerRunning || (e.power4 && e.power4.active), tan = Math.tan((cam.fov * Math.PI) / 360);
      let load = 0;
      for (const a of e.atmoActive || []) {
        if (a.low) a.low.visible = false;
        if (film || !a.cloud.visible || !a.group.visible) continue;
        const R = a.cu.uCloudR ? a.cu.uCloudR.value : a.u.uCloudR.value, D = Math.max(1e-9, a.group.position.distanceTo(cam.position));
        const q = R / Math.sqrt(Math.max(D * D - R * R, 1e-12)) / tan, share = D < R * 1.1 ? 1 : Math.min(1, (Math.PI * q * q) / (4 * cam.aspect));
        if (D > R * 1.1 && this.v.copy(a.group.position).sub(cam.position).dot(this.fwd) < -R) continue; // за спиной
        load += share;
        if (share > 0.06) list.push(a);
      }
      const scale = Math.max(CFG.minScaleAir, Math.sqrt(CFG.fullShareAir / Math.max(load, 1e-6)));
      if (scale >= 0.75 || !list.length) return;
      this._low(() => list.forEach((a, i) => {
        if (!a.low) this._lowCloud(a);
        a.group.updateMatrixWorld();
        const lm = a.low.material;
        this._into(first + i, a.cloud, scale, lm.uniforms);
        a.low.scale.copy(a.cloud.scale);
        a.low.position.copy(a.cloud.position);
        a.low.quaternion.copy(a.cloud.quaternion);
        a.low.renderOrder = a.cloud.renderOrder;
        lm.side = a.cloud.material.side;
        a.cloud.visible = false;
        a.low.visible = true;
      }));
    }

    // f рисует в мелкие картинки; после неё настройки экрана возвращаются
    _low(f) {
      const r = this.e.renderer, was = r.getRenderTarget(), alpha = r.getClearAlpha(), auto = r.autoClear;
      r.getClearColor(this.oldClear);
      r.setClearColor(0x000000, 0);
      r.autoClear = true;
      try { f(); } finally {
        r.setRenderTarget(was);
        r.setClearColor(this.oldClear, alpha);
        r.autoClear = auto;
      }
    }

    _into(i, mesh, scale, u) {
      const t = this._target(i), W = this.size.x, H = this.size.y;
      const w = Math.max(1, Math.min(t.width, Math.round(W * scale))), h = Math.max(1, Math.min(t.height, Math.round(H * scale)));
      t.viewport.set(0, 0, w, h);
      this.e.renderer.setRenderTarget(t);
      this.draw(mesh, this.e.camera);
      u.uLow.value = t.texture;
      u.uLowR.value.set(w / W / t.width, h / H / t.height, (w - 0.5) / t.width, (h - 0.5) / t.height);
    }

    // после того как камера встала на место кадра
    prepare() {
      const cam = this.e.camera;
      if (this.e.atmoActive && this.e.atmoActive.length) { cam.updateMatrixWorld(); cam.getWorldDirection(this.fwd); }
      this._intercepts(this._ground());
    }

    // взрывы у земли; возвращает, сколько картинок занято
    _ground() {
      const e = this.e, cam = e.camera, mods = this._mods();
      let any = false, load = 0;
      for (const m of mods) if (m) for (const s of m.slots) {
        if (!s.low) continue;
        s.low.visible = false;
        if (s.on) any = true;
      }
      if (!any) return 0;
      cam.updateMatrixWorld();
      cam.getWorldDirection(this.fwd);
      this._models();
      const tan = Math.tan((cam.fov * Math.PI) / 360), list = [];
      let pad = Infinity; // ближайший густой стартовый дым
      const sp = e.solidPlume;
      if (sp) for (const u of sp.units) if (sp.clock - u.at < CFG.padSmokeSec) pad = Math.min(pad, Math.hypot(u.x - cam.position.x, u.y - cam.position.y, u.z - cam.position.z) + u.r);
      for (const m of mods) {
        if (!m) continue;
        let first = Infinity;
        for (const s of m.slots) {
          if (!s.on || !s.low) continue;
          const u = s.u, k = u.uU ? u.uU.value : (m.scale || 1) / 4000;
          const c = this.c.copy(u.uDrift.value).multiplyScalar(k).add(s.pos);
          c.y += u.uBound.value.x * k;
          const R = u.uBound.value.y * k, D = Math.max(1e-9, c.distanceTo(cam.position)), inside = D <= R * 1.15;
          first = Math.min(first, D - R);
          // глубина: гора закрывает облако по-настоящему, иначе щит встаёт сразу за ближней моделью
          const far = inside || s.hid ? 0 : this._front(c, R, D), g = s.hid ? 0 : this._front(s.pos, u.uSize.value * k, Math.max(1e-9, s.pos.distanceTo(cam.position)), true);
          u.uPull.value = far ? far / (D - R) : 1;
          u.uOcc.value = g;
          s.smoke.material.depthTest = s.low.material.depthTest = s.hid || far > 0;
          s.ground.material.depthTest = s.hid || g > 0;
          s.smoke.visible = true;
          const ahead = this.v.copy(c).sub(cam.position).dot(this.fwd);
          if (!inside && ahead < -R) continue; // за спиной
          const q = R / Math.sqrt(Math.max(D * D - R * R, 1e-12)) / tan;
          const share = inside ? 1 : Math.min(1, (Math.PI * q * q) / (4 * cam.aspect));
          load += share;
          if (share > 0.04) list.push({ s, share });
        }
        m.group.renderOrder = first > pad ? 29.5 : 31; // стартовый дым рядом закрывает дальний взрыв
      }
      const scale = Math.max(CFG.minScale, Math.sqrt(CFG.fullShare / Math.max(load, 1e-6)));
      if (scale >= 0.75 || !list.length) return 0;
      this._low(() => list.forEach(({ s, share }, i) => {
        if (share > 0.5) s.u.uSteps.value = Math.min(s.u.uSteps.value, CFG.stepsNear);
        this._into(i, s.smoke, scale, s.u);
        s.low.position.copy(s.smoke.position);
        s.low.updateMatrixWorld();
        s.low.renderOrder = s.smoke.renderOrder;
        s.smoke.visible = false;
        s.low.visible = true;
      }));
      return list.length;
    }
  }
  BlastView.CONFIG = CFG;
  BlastView.FRAG = FRAG;
  window.BlastView = BlastView;
})();
