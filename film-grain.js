// Зерно плёнки: слабый шум поверх готового 3D-кадра, новый в каждом кадре. Рисуется в тот же холст последним проходом,
// поэтому кнопки и панели (обычный HTML) не затрагивает. Выключено — проход не выполняется, картинка и скорость прежние.
(function () {
  'use strict';

  class FilmGrain {
    constructor(renderer) {
      this.renderer = renderer;
      this.on = false;
      this.intensity = 0.05; // 0..1: наибольшее отклонение яркости точки
      this.scene = new THREE.Scene();
      this.camera = new THREE.Camera();
      this.u = { uSeed: { value: new THREE.Vector2() }, uSize: { value: 1 }, uAmount: { value: this.intensity } };
      const g = new THREE.BufferGeometry(); // один треугольник на весь экран
      g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
      const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
        uniforms: this.u,
        vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: `
          precision highp float;
          uniform vec2 uSeed;
          uniform float uSize, uAmount;
          float hash(vec2 p) {
            vec3 q = fract(vec3(p.xyx) * 0.1031);
            q += dot(q, q.yzx + 33.33);
            return fract((q.x + q.y) * q.z);
          }
          void main() {
            vec2 p = floor(gl_FragCoord.xy / uSize);
            float n = hash(p + uSeed) - hash(p + uSeed.yx + 517.0); // −1..1, чаще около нуля, в среднем 0
            gl_FragColor = vec4(vec3(step(0.0, n)), abs(n) * uAmount); // светлее или темнее исходной точки
          }`,
        transparent: true,
        depthTest: false,
        depthWrite: false
      }));
      mesh.frustumCulled = false;
      this.scene.add(mesh);
    }

    draw() {
      if (!this.on || this.intensity <= 0) return;
      const r = this.renderer, auto = r.autoClear;
      this.u.uSeed.value.set(Math.floor(FilmGrain.random() * 4096), Math.floor(FilmGrain.random() * 4096));
      this.u.uSize.value = Math.max(1, r.getPixelRatio()); // зерно одного размера на обычном и на чётком экране
      this.u.uAmount.value = this.intensity;
      r.autoClear = false;
      r.render(this.scene, this.camera);
      r.autoClear = auto;
    }
  }
  FilmGrain.random = Math.random;

  window.FilmGrain = FilmGrain;
})();
