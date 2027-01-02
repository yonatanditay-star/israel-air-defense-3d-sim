// Свет от вспышки перехвата ночью: на доли секунды загорается дымка вокруг взрыва и светлеет земля под ним.
// Форма пятна, цвет и время сняты с настоящей ночной съёмки: подъём ~0,08 с, спад в e раз за ~0,13 с, рядом со взрывом ярко,
// в 30° от него свет слабее вчетверо. Сила — по массе взрывчатки, расстоянию и воздуху между камерой и взрывом.
// Огонь внутри клуба остывает не сразу: вспышка сжимается в точку и догорает ещё ~0,5 с, у большого заряда дольше.
// Удары о землю светят так же. «Хец-3» бьёт в пустоте: короткая белая вспышка без зарева, дымки там нет.
// Облака рядом со вспышкой освещает clouds2.js. Днём и в роликах Power не работает.
// Движок не правится: подключается после entry-glow.js
(function () {
  'use strict';
  const Engine = window.DefenseEngine3D;
  if (!Engine) return;

  const CFG = {
    amp: 0.80,              // прибавка к небу у самого взрыва: 8 кг тротила в 5 км от камеры
    maxAmp: 0.50,           // предел для всех вспышек вместе: залп не превращает экран в стробоскоп
    refKg: 8, refKm: 5, kgPow: 0.25, kmPow: 0.7, // небо: сила от массы и расстояния
    bloomKgPow: 0.35, durPow: 1 / 3, durMax: 1.8, // сияние вокруг взрыва и длительность: большой заряд ярче и гаснет дольше (как корень кубический из массы)
    pxKgPow: 0.22, pxMax: 2,  // издалека взрыв 165 кг виден крупнее, чем 8 кг
    riseSec: 0.05, holdSec: 0.08, tauSec: 0.13, endSec: 1.3,
    coreDeg: 14, widePow: 1.7,
    bloom: 0.95, bloomDeg: 1.9, // засветка вокруг самой вспышки, как в глазу и объективе
    closeK: 0.45,           // камера вплотную (кинокадр в замедлении): небо светится слабее, чтобы не закрыть сам взрыв
    fireTauSec: 0.20, fireEndSec: 0.8, fireK: 2.6, // догорание огня: спад, полный конец и яркость внутри дыма (для 8 кг)
    exo: { kb: 1.25, refKm: 30, kmPow: 0.25, tauSec: 0.10, size: 0.42 }, // «Хец-3»: яркость, расстояние для неё, спад, ширина засветки (дальше — мельче)
    groundSky: 0.6, groundBloom: 0.45,      // удар о землю: засветку частью закрывают земля и пыль
    airKm: 7,               // выше воздух редеет, и светиться нечему
    color: [1.0, 0.45, 0.12],
    groundKm: 2.4,          // радиус заметного света на земле для той же вспышки 8 кг
    // Взрывается ли заряд самой цели. Да — большая оранжевая вспышка на полнеба. Нет — только короткий хлопок перехватчика:
    // осколочная часть светит миллисекунды, неба почти не зажигает. Доля подобрана так, чтобы средний взрыв остался прежним
    cookOff: 0.5, popSky: 0.22, popGlow: 0.45, popFire: 0.35,
    slingFire: 0.7, slingDur: 1.25, // «Праща»: удар корпусом на огромной скорости раскаляет обломки, свет гаснет не сразу
    chargeKg: { 'iron-dome': 5, 'davids-sling': 15, 'arrow-2': 150 }, // «Праща» бьёт корпусом: взрывчатки нет, света меньше
    targetKg: { rocket: 6.4, uav: 40, cruise: 300, ghadr: 500, ballistic: 700, other: 0, stage: 0 }
  };
  window.SKY_FLASH_CONFIG = CFG;
  const N = 4;
  const clamp01 = (x) => Math.max(0, Math.min(1, x));

  class SkyFlash {
    constructor(e) {
      this.e = e;
      this.list = [];
      const T = THREE, g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
      this.u = {
        uF: { value: Array.from({ length: N }, () => new T.Vector4()) }, // куда смотреть и сила
        uB: { value: new Array(N).fill(0) }, // сияние вокруг самого взрыва: от воздуха не зависит
        uW: { value: new Array(N).fill(0) }, // больше нуля — белая вспышка в космосе, число — её ширина
        uCol: { value: new T.Vector3(...CFG.color) }, uMax: { value: CFG.maxAmp }, uDip: { value: 0 }, uBloom: { value: new T.Vector2(CFG.bloom, (CFG.bloomDeg * Math.PI) / 180) },
        uShape: { value: new T.Vector2((CFG.coreDeg * Math.PI) / 180, CFG.widePow) },
        uX: { value: new T.Vector3() }, uY: { value: new T.Vector3() }, uZ: { value: new T.Vector3() }
      };
      this.mesh = new T.Mesh(g, new T.ShaderMaterial({
        uniforms: this.u,
        vertexShader: `uniform vec3 uX, uY, uZ; varying vec3 vR;
          void main() { vR = uZ + uX * position.x + uY * position.y; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
        fragmentShader: `uniform vec4 uF[${N}]; uniform float uB[${N}], uW[${N}]; uniform vec3 uCol; uniform float uMax; uniform vec2 uShape, uBloom; uniform float uDip; varying vec3 vR;
          void main() {
            vec3 r = normalize(vR);
            float s = 0.0, b = 0.0, w = 0.0;
            for (int i = 0; i < ${N}; i++) {
              if (uF[i].w <= 0.0 && uB[i] <= 0.0) break;
              float a = 2.0 * asin(clamp(0.5 * distance(r, uF[i].xyz), 0.0, 1.0));
              s += uF[i].w / (1.0 + pow(a / uShape.x, uShape.y));
              float q = (1.0 - exp(-uB[i] * 1.6)) / (1.0 + pow(a / (uBloom.y * (uW[i] > 0.0 ? uW[i] : 1.0)), 2.4));
              if (uW[i] > 0.0) w += q; else b += q;
            }
            s *= mix(0.85, 1.12, exp(-max(r.y, 0.0) * 4.0)); // у горизонта дымка гуще
            s *= mix(0.22, 1.0, exp(-max(-(r.y + uDip), 0.0) * 13.0)); // ниже горизонта дымки на пути мало: свет плавно сходит на нет
            s = uMax * (1.0 - exp(-s / uMax));
            float n = (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0; // без ступеней
            gl_FragColor = vec4(max(mix(uCol, vec3(1.0, 0.62, 0.30), smoothstep(0.30, 0.55, s)) * s + vec3(1.0, 0.62, 0.18) * uBloom.x * min(b, 1.0) + vec3(0.92, 0.95, 1.0) * min(w, 1.0) + n, 0.0), 1.0);
          }`,
        transparent: true, depthWrite: false, depthTest: false, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor
      }));
      this.mesh.name = 'sky-flash';
      this.mesh.frustumCulled = false;
      this.mesh.renderOrder = 15.3; // после карты и облаков: дымка перед ними тоже светится; следы, ракеты и сама вспышка поверх
      this.mesh.visible = false;
      e.scene.add(this.mesh);
      this.night = 0;
      this.warm = 2; // шейдер собирается заранее, а не в миг первого взрыва
      const fires = e.dayTime && e.dayTime._fires;
      if (fires) e.dayTime._fires = (on, ...a) => { fires.call(e.dayTime, on, ...a); if (on) this.ground(); };
    }

    add(pos, kg, kind, sky = 1, glow = 1) {
      if (this.list.length > 60) this.list.shift();
      const m = Math.max(kg, 0.5) / CFG.refKg;
      this.list.push({ pos: pos.clone(), k: sky * Math.pow(m, CFG.kgPow), kb: glow * (kind === 'exo' ? 1 : Math.pow(m, CFG.bloomKgPow)), dur: Math.min(CFG.durMax, Math.max(0.7, Math.pow(m, CFG.durPow))), age: 0, fresh: true, v: 0, b: 0, kind });
    }

    step(dt) {
      if (!(dt > 0)) return;
      for (let i = this.list.length - 1; i >= 0; i--) {
        const f = this.list[i];
        f.age += f.fresh ? Math.min(dt, CFG.riseSec) : dt; // на ускорении первый кадр показывает пик
        f.fresh = false;
        if (f.age > CFG.endSec) this.list.splice(i, 1);
      }
    }

    light(f) {
      const t = f.age, r = clamp01(t / CFG.riseSec);
      if (f.kind === 'exo') return Math.exp(-Math.max(0, t - 0.03) / CFG.exo.tauSec);
      return r * r * (3 - 2 * r) * (t < CFG.holdSec ? 1 : Math.exp(-(t - CFG.holdSec) / (CFG.tauSec * f.dur)));
    }

    // Самая яркая вспышка занимает на земле место самого слабого из четырёх огней
    ground() {
      const F = window.DAYTIME_UNIFORMS && window.DAYTIME_UNIFORMS.uTodFire.value;
      if (!F || !this.list.length) return;
      const K = window.KM_TO_UNITS, c = this.e.camera.position, seen = (x, y, z, R) => R / (Math.hypot(x - c.x, y - c.y, z - c.z) + R);
      for (const f of this.list) {
        if (f.kind === 'exo') continue;
        const R = CFG.groundKm * K * f.k * Math.sqrt(this.light(f)) * this.night;
        if (R < 0.02 * K) continue;
        let b = 0;
        for (let i = 1; i < N; i++) if ((F[i].w > 0 ? seen(F[i].x, F[i].y, F[i].z, F[i].w) : 0) < (F[b].w > 0 ? seen(F[b].x, F[b].y, F[b].z, F[b].w) : 0)) b = i;
        if (!(F[b].w > 0) || seen(f.pos.x, f.pos.y, f.pos.z, R) > seen(F[b].x, F[b].y, F[b].z, F[b].w)) F[b].set(f.pos.x, f.pos.y, f.pos.z, R);
      }
    }

    draw(night) {
      const c = this.e.camera, K = window.KM_TO_UNITS, F = this.u.uF.value;
      this.night = night;
      for (const f of this.list) {
        const km = Math.max(0.05, c.position.distanceTo(f.pos) / K), low = Math.max(0, Math.min(c.position.y, f.pos.y) / K);
        if (f.kind === 'exo') {
          f.v = 0;
          f.size = CFG.exo.size * Math.min(1, Math.max(0.3, Math.sqrt((2 * CFG.exo.refKm) / km)));
          f.b = f.kb * CFG.exo.kb * Math.pow(CFG.exo.refKm / Math.max(km, CFG.exo.refKm / 4), CFG.exo.kmPow) * this.light(f) * night;
          continue;
        }
        const a = CFG.amp * Math.pow(CFG.refKm / Math.max(km, 1.5), CFG.kmPow) * this.light(f) * night * (CFG.closeK + (1 - CFG.closeK) * clamp01((km - 0.3) / 1.2));
        f.v = a * f.k * Math.exp(-low / CFG.airKm);
        // удар о землю за горизонтом: самого огня не видно, остаётся зарево
        f.b = a * f.kb * (f.kind === 'ground' ? CFG.groundBloom * (1 - clamp01((km / (113 * Math.sqrt(Math.max(0, c.position.y / K)) + 4) - 0.8) / 0.4)) : 1);
      }
      if (this.list.length > 1) this.list.sort((a, b) => b.v + b.b - a.v - a.b);
      let n = 0;
      for (let i = 0; i < N; i++) {
        const f = this.list[i];
        if (!f || !(f.v + f.b > 0.006)) break;
        const x = f.pos.x - c.position.x, y = f.pos.y - c.position.y, z = f.pos.z - c.position.z, l = Math.hypot(x, y, z) || 1;
        this.u.uB.value[n] = f.b;
        this.u.uW.value[n] = f.kind === 'exo' ? f.size : 0;
        F[n++].set(x / l, y / l, z / l, f.v);
      }
      for (let i = n; i < N; i++) F[i].w = this.u.uB.value[i] = 0;
      this.mesh.visible = n > 0 || this.warm > 0;
      if (this.warm > 0) this.warm--;
      if (!n) return;
      c.updateMatrixWorld();
      const m = c.matrixWorld.elements, p = c.projectionMatrix.elements;
      this.u.uX.value.set(m[0], m[1], m[2]).multiplyScalar(1 / p[0]);
      this.u.uY.value.set(m[4], m[5], m[6]).multiplyScalar(1 / p[5]);
      this.u.uDip.value = Math.sqrt((2 * Math.max(0, c.position.y / K)) / 6371); // на сколько горизонт ниже с высоты
      this.u.uZ.value.set(-m[8], -m[9], -m[10]).addScaledVector(this.u.uX.value, p[8]).addScaledVector(this.u.uY.value, p[9]); // на телефоне центр кадра сдвинут
    }
  }

  const P = Engine.prototype, of = (e) => e.skyFlash || (e.skyFlash = new SkyFlash(e));
  const night = (e) => (e.dayTime && e._simFxOn() ? e.dayTime.night() : 0);
  const spawn = P._spawnAtmoIntercept;
  P._spawnAtmoIntercept = function (pos, cls, modelType) {
    const warhead = CFG.targetKg[modelType === undefined ? 'rocket' : modelType] || 0, own = CFG.chargeKg[cls] || 5;
    const B = this._simFxOn() && window.ATMO_BLAST_CONFIG, share = B && B.share;
    const cook = warhead > 0 && Math.random() < CFG.cookOff, kg = own + (cook ? warhead : 0);
    if (B) B.share = cook ? 1 : 0; // размер клуба и вспышки вблизи — по тому же исходу
    spawn.apply(this, arguments);
    if (B) B.share = share;
    const A = this.atmoActive && this.atmoActive[this.atmoActive.length - 1], big = cook || own >= 100; // «Хец-2» яркий и сам по себе
    if (A && A.fresh && A.origin.equals(pos)) {
      A.seenK = Math.min(CFG.pxMax, Math.pow(kg / CFG.refKg, CFG.pxKgPow));
      A.fireDur = Math.min(CFG.durMax, Math.max(0.7, Math.cbrt(kg / CFG.refKg)));
      A.fireK = big ? 1 : cls === 'davids-sling' ? CFG.slingFire : CFG.popFire;
      if (cls === 'davids-sling') A.fireDur = Math.max(A.fireDur, CFG.slingDur);
      A.cook = cook;
    }
    if (night(this) > 0.01) of(this).add(pos, kg, 'air', big ? 1 : CFG.popSky, big ? 1 : CFG.popGlow);
  };
  const exo = P._spawnExoInterceptHalo;
  P._spawnExoInterceptHalo = function (pos, impulse, sysId, ic, threat) {
    exo.apply(this, arguments);
    if (sysId === 'arrow-3' && night(this) > 0.01) of(this).add(pos, 100, 'exo', 1, threat ? 1 : 0.25); // промах: самоликвидация без столкновения почти не светит
  };
  const boom = P._spawnExplosionFX;
  P._spawnExplosionFX = function (pos, colorHex, isMiss, modelType) {
    boom.apply(this, arguments);
    const kg = isMiss ? CFG.targetKg[modelType === undefined ? 'rocket' : modelType] : 0;
    if (kg > 0 && night(this) > 0.01) {
      const at = pos.clone();
      at.y = Math.max(at.y, this.showTerrain3D ? this.getTerrainY(pos.x, pos.z) : 0) + 0.003 * Math.cbrt(kg) * window.KM_TO_UNITS; // середина огненного шара
      of(this).add(at, kg, 'ground', CFG.groundSky);
    }
  };
  // Издалека размер вспышки на экране зависел только от расстояния: «Град» и крылатая ракета выглядели одинаково
  const drawAtmo = P._drawAtmoIntercepts;
  P._drawAtmoIntercepts = function () {
    drawAtmo.apply(this, arguments);
    const nk = night(this);
    if (!(nk > 0.01) || !this.atmoActive) return;
    const c = this.camera, px = this.renderer.domElement.height / (2 * Math.tan((c.fov * Math.PI) / 360));
    for (const A of this.atmoActive) {
      const d = c.position.distanceTo(A.group.position), dur = A.fireDur || 1;
      if (A.age < CFG.fireEndSec * dur) { // огонь догорает: пятно сжимается, дым ещё светится изнутри
        const x = A.age / dur, g = Math.exp(-Math.max(0, x - 0.06) / CFG.fireTauSec) * (1 - clamp01((x / CFG.fireEndSec - 0.7) / 0.3)), far = nk * (A.fireK || 1) * (1 - 0.75 * clamp01((d / window.KM_TO_UNITS - 20) / 120));
        A.fu.uSize.value *= (0.6 + 0.4 * Math.min(1, g * 1.5)) * (A.fireK < 1 ? 0.7 : 1);
        A.fu.uK.value = Math.max(A.flash.visible ? A.fu.uK.value : 0, 1.5 * far * Math.pow(g, 0.7));
        A.flash.visible = A.fu.uK.value > 0.02;
        A.cu.uGlow.value = Math.max(A.cu.uGlow.value, CFG.fireK * far * g);
        A.u.uGlow.value = Math.max(A.u.uGlow.value, 0.7 * CFG.fireK * far * g);
      }
      if (!A.flash.visible || !(A.seenK > 1)) continue;
      const t = clamp01((d / window.KM_TO_UNITS - 12) / 78), far = t * t * (3 - 2 * t);
      A.fu.uSize.value = Math.max(A.fu.uSize.value, ((3 + 14 * (1 - far)) * nk * d * A.seenK) / px);
    }
  };
  const reset = P._resetAtmoIntercepts;
  P._resetAtmoIntercepts = function () {
    reset.apply(this, arguments);
    if (this.skyFlash) this.skyFlash.list.length = 0;
  };
  const step = P._updateAtmoIntercepts;
  P._updateAtmoIntercepts = function (simDt) {
    step.apply(this, arguments);
    if (this.skyFlash) this.skyFlash.step(simDt);
  };
  const update = P._update;
  P._update = function (dt) {
    if (this.dayTime) of(this);
    update.call(this, dt);
    if (this.skyFlash) this.skyFlash.draw(night(this));
  };
})();
