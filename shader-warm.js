// Сборка шейдеров без заморозки страницы.
// three.js r128 собирает шейдеры по одному и после каждого ждёт видеокарту: в Windows это по 0,1–0,3 с на шейдер,
// а их в игре около 90. Здесь все они отдаются драйверу разом, он собирает их параллельно в своих потоках
// (KHR_parallel_shader_compile), а страница тем временем живёт. Готовые программы подключаются, когда видеокарта
// закончит. Если шейдер понадобился раньше, он дособирается на месте, как раньше.
(function () {
  const ACTIVE_UNIFORMS = 0x8b86, LINK_STATUS = 0x8b82, COMPLETION = 0x91b1;

  class ShaderWarm {
    constructor(renderer) {
      this.r = renderer;
      renderer.shaderWarm = this;
      this.gl = renderer.getContext();
      this.ext = this.gl.getExtension('KHR_parallel_shader_compile');
      this.pending = new Map(); // программа three.js → материалы, которым нужны её uniform
      this.gathering = false;
      renderer.debug.checkShaderErrors = false; // проверка ждала видеокарту; ошибки сборки пишет _finish
      const gl = this.gl, ask = gl.getProgramParameter;
      gl.getProgramParameter = (p, q) => (this.gathering && q === ACTIVE_UNIFORMS ? 0 : ask.call(gl, p, q));
    }

    // Отдать драйверу шейдеры объектов. each(fn) обходит объекты, scene даёт свет, туман и окружение.
    // Возвращает функцию «всё ли готово»
    add(scene, camera, each) {
      const seen = [], view = {
        isScene: true, fog: scene.fog, environment: scene.environment,
        traverseVisible: (fn) => scene.traverseVisible(fn),
        traverse: (fn) => each((o) => { if (o.material) { fn(o); for (const m of [].concat(o.material)) seen.push(m); } })
      };
      const before = new Set(this.r.info.programs);
      this.gathering = true;
      try { this.r.compile(view, camera); } finally { this.gathering = false; }
      for (const p of this.r.info.programs) if (!before.has(p)) this._defer(p);
      const wait = new Set();
      for (const m of seen) {
        const s = this.r.properties.get(m), mats = this.pending.get(s.currentProgram);
        if (mats) { mats.add(m); wait.add(s.currentProgram); }
      }
      return () => {
        for (const p of wait) {
          if (this.pending.has(p) && !this.done(p)) return false;
          wait.delete(p);
        }
        return true;
      };
    }

    done(p) { return !this.ext || !p.program || this.gl.getProgramParameter(p.program, COMPLETION); }

    // Первое же обращение к uniform программы (то есть отрисовка) подключает её по-настоящему
    _defer(p) {
      const empty = p.getUniforms();
      this.pending.set(p, new Set());
      p.getUniforms = () => (this.gathering ? empty : this._finish(p, empty.constructor));
    }

    _finish(p, Uniforms) {
      const mats = this.pending.get(p), gl = this.gl;
      this.pending.delete(p);
      if (!gl.getProgramParameter(p.program, LINK_STATUS) && !gl.isContextLost()) console.error('Шейдер не собрался:', p.name, gl.getProgramInfoLog(p.program));
      const u = new Uniforms(gl, p.program);
      p.getUniforms = () => u;
      for (const m of mats || []) {
        const s = this.r.properties.get(m);
        if (s.currentProgram === p) s.uniformsList = Uniforms.seqWithValue(u.seq, s.uniforms);
      }
      return u;
    }

    // Сотни плиток карты с одним шейдером отправляли видеокарте одни и те же общие значения. Полный список идёт с первой
    // плиткой кадра, у остальных — только собственные значения (own) и текстуры
    share(m, own) {
      const s = this.r.properties.get(m), info = this.r.info.render;
      if (s.__shared) return;
      let full = s.uniformsList, short = null;
      Object.defineProperty(s, 'uniformsList', {
        configurable: true, enumerable: true,
        set(v) { full = v; short = null; },
        get() {
          const p = s.currentProgram;
          if (!full || !p) return full;
          if (p.__sharedFrame !== info.frame) { p.__sharedFrame = info.frame; return full; }
          return short || (short = full.filter((u) => { const v = s.uniforms[u.id].value; return own.has(u.id) || (v && v.isTexture) || v === null; }));
        }
      });
      s.__shared = true;
    }
  }

  window.ShaderWarm = ShaderWarm;
})();
