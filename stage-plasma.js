// Плазменный кокон падающей ступени: ударная волна с наветренной стороны и хвост, который срывается со всего корпуса.
// Свечение считается по лучу вокруг настоящего корпуса (отрезок с радиусом) в его текущем повороте, поэтому зазора между ступенью и плазмой нет.
// Все размеры в шейдере — метры, оси: z — куда сносит поток, x и y — поперёк.
(function () {
  'use strict';
  const CFG = { tailM: 330, steps: 46, nearU: [0.26, 0.45] }; // дальше nearU корпуса почти не видно, там работает лента
  const VERT = `
    uniform vec3 uLo, uHi, uX, uY, uZ;
    uniform float uU;
    varying vec3 vP;
    void main() {
      vP = mix(uLo, uHi, position + 0.5);
      gl_Position = projectionMatrix * modelViewMatrix * vec4((uX * vP.x + uY * vP.y + uZ * vP.z) * uU, 1.0);
    }`;
  const FRAG = `
    precision highp sampler3D;
    uniform sampler3D uVol;
    uniform vec3 uLo, uHi, uCam, uA, uB; // uA, uB — концы корпуса
    uniform float uR, uP, uT;
    varying vec3 vP;
    float capHit(vec3 ro, vec3 rd, vec3 a, vec3 b, float r) { // луч и корпус со скруглёнными концами
      vec3 ba = b - a, oa = ro - a;
      float baba = dot(ba, ba), bard = dot(ba, rd), baoa = dot(ba, oa), rdoa = dot(rd, oa), oaoa = dot(oa, oa);
      float A = baba - bard * bard, B = baba * rdoa - baoa * bard, C = baba * oaoa - baoa * baoa - r * r * baba, h = B * B - A * C;
      if (h < 0.0) return -1.0;
      float t = (-B - sqrt(h)) / max(A, 1e-5), y = baoa + t * bard;
      if (y > 0.0 && y < baba) return t;
      vec3 oc = y <= 0.0 ? oa : ro - b;
      B = dot(rd, oc); C = dot(oc, oc) - r * r; h = B * B - C;
      return h > 0.0 ? -B - sqrt(h) : -1.0;
    }
    void main() {
      vec3 rd = normalize(vP - uCam), inv = 1.0 / (rd + vec3(1e-6)), q0 = (uLo - uCam) * inv, q1 = (uHi - uCam) * inv, mn = min(q0, q1), mx = max(q0, q1);
      float t = max(max(max(mn.x, mn.y), mn.z), 0.0), end = min(min(mx.x, mx.y), mx.z);
      float hit = capHit(uCam, rd, uA, uB, uR * 0.96);
      if (hit > 0.0) end = min(end, hit);
      if (end <= t) discard;
      vec3 ab = uB - uA, acc = vec3(0.0);
      float l2 = dot(ab.xy, ab.xy), r2 = uR * uR, len2 = dot(ab, ab);
      float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      bool first = true;
      for (int i = 0; i < ${CFG.steps}; i++) {
        vec3 p = uCam + rd * t;
        // ближайшая точка корпуса и сторона, которой она обращена к потоку
        vec3 n = p - (uA + ab * clamp(dot(p - uA, ab) / len2, 0.0, 1.0));
        float dc = length(n), wind = -n.z / max(dc, 1e-3);
        // тень корпуса по потоку: расстояние до полосы, которую он заметает
        float nk = mix(1.0, 0.34, 1.0 - exp(-max(p.z, 0.0) / 26.0)); // за корпусом поток смыкается, хвост сужается
        vec2 a2 = uA.xy * nk, b2 = ab.xy * nk;
        float k = clamp((dot(p.xy - a2, b2) + 0.5 * r2) / (l2 * nk * nk + r2), 0.0, 1.0);
        float dp = length(p.xy - a2 - b2 * k), s = p.z - uA.z - ab.z * k, sp = max(s, 0.0);
        float w = uR * 1.2 + 0.038 * sp;
        float dSweep = s > 0.0 ? dp : length(vec2(dp, s));
        float st = max(0.30 * uR + 0.022 * sp, 0.42 * max(min(dc, dSweep) - 1.6 * w, 0.0));
        if (first) { t += st * jit; first = false; continue; }
        if (t > end) break;
        st = min(st, end - t + 0.02);
        vec4 nz = texture(uVol, vec3(p.xy * 0.085 / nk, s * 0.0035 - uT * 0.9));
        float nf = texture(uVol, vec3(p.xy * 0.21 / nk + 0.3, s * 0.012 - uT * 2.1)).a;
        // ударная волна: светлая оболочка перед корпусом, по бокам тоньше и слабее
        float sh = (dc - uR * 1.28) / (uR * 0.42), face = smoothstep(-0.55, 0.95, wind);
        float front = exp(-sh * sh) * face * face * (0.8 + 0.4 * nf);
        float veil = exp(-max(dc - uR, 0.0) / (uR * 1.5)) * smoothstep(-1.0, 0.6, wind) * 0.24;
        // хвост: срывается со всей длины корпуса и редеет назад
        float g = dp / w, tail = exp(-g * g) * smoothstep(-0.8 * uR, 2.2 * uR, s) * (uR * 1.2 / w) * (0.72 * exp(-sp / 13.0) + 0.28 * exp(-sp / 85.0));
        tail *= mix(1.0, pow(smoothstep(0.30, 0.74, nz.a * 0.55 + nf * 0.45), 1.6) * 2.1, smoothstep(0.0, 9.0 * uR, sp));
        float hot = exp(-sp / (uR * 9.0));
        vec3 tc = mix(vec3(0.80, 0.27, 0.075), vec3(1.0, 0.50, 0.15), hot);
        acc += (vec3(1.0, 0.80, 0.46) * front * 1.9 + vec3(1.0, 0.60, 0.26) * veil + tc * tail * mix(0.42, 0.62, hot)) * (st / uR);
        t += st;
        if (t >= end) break;
      }
      vec3 c = 1.0 - exp(-acc * uP);
      float a = max(c.r, max(c.g, c.b));
      if (a < 0.004) discard;
      gl_FragColor = vec4(c, a * 0.72); // часть фона закрыта: на светлом небе плазма остаётся оранжевой, а не розовой
    }`;

  class StagePlasma {
    constructor(parent, vol) {
      const v3 = () => ({ value: new THREE.Vector3() });
      this.u = { uVol: { value: vol }, uLo: v3(), uHi: v3(), uCam: v3(), uA: v3(), uB: v3(), uX: v3(), uY: v3(), uZ: v3(), uU: { value: 1 }, uR: { value: 1 }, uP: { value: 0 }, uT: { value: 0 } };
      this.mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.ShaderMaterial({
        uniforms: this.u, vertexShader: VERT, fragmentShader: FRAG, side: THREE.BackSide, transparent: true, depthTest: false, depthWrite: false,
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor
      }));
      this.mesh.frustumCulled = false;
      this.mesh.renderOrder = 21;
      this.mesh.visible = false;
      this.parent = parent;
      parent.add(this.mesh);
      this.c = new THREE.Vector3();
    }
    // a, b — концы корпуса в сцене, dir — единичный вектор скорости, rad — радиус (единицы сцены), power 0…1
    set(a, b, dir, rad, power, time, cam) {
      const u = this.u, U = window.KM_TO_UNITS / 1000, c = this.c.addVectors(a, b).multiplyScalar(0.5), Z = u.uZ.value.copy(dir).negate(), X = u.uX.value, Y = u.uY.value;
      X.set(0, 1, 0).cross(Z);
      if (X.lengthSq() < 1e-4) X.set(1, 0, 0).cross(Z);
      X.normalize();
      Y.crossVectors(Z, X);
      const put = (o, p) => { const x = p.x - c.x, y = p.y - c.y, z = p.z - c.z; o.value.set((x * X.x + y * X.y + z * X.z) / U, (x * Y.x + y * Y.y + z * Y.z) / U, (x * Z.x + y * Z.y + z * Z.z) / U); };
      put(u.uA, a); put(u.uB, b); put(u.uCam, cam);
      const R = rad / U, A = u.uA.value, B = u.uB.value, side = 4 * R + 0.05 * CFG.tailM * 1.3, hx = Math.abs(A.x - B.x) / 2, hy = Math.abs(A.y - B.y) / 2, hz = Math.abs(A.z - B.z) / 2;
      u.uLo.value.set(-hx - side, -hy - side, -hz - 5 * R);
      u.uHi.value.set(hx + side, hy + side, hz + CFG.tailM);
      u.uU.value = U; u.uR.value = R; u.uP.value = power; u.uT.value = time;
      this.mesh.position.copy(c);
      this.mesh.visible = true;
    }
    dispose() { this.parent.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
  }
  StagePlasma.CONFIG = CFG;
  window.StagePlasma = StagePlasma;
})();
