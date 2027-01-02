// Раскалённые и горящие обломки после перехвата ночью. Каждый обломок летит сам: скорость цели или перехватчика плюс разлёт,
// торможение о воздух по своей массе и площади, притяжение. Светит он от трёх причин:
//   искра — металл, раскалённый подрывом, остывает за секунду-две;
//   горящий кусок — остатки топлива или обшивки, горит секунды, у БПЛА и крылатых ракет до самой земли;
//   вход в воздух — быстрый обломок светится, пока тормозит (обломки после «Хец-3» вспыхивают уже в атмосфере, через десятки секунд).
// Яркость на экране считает entry-glow.js: мощность, расстояние, воздух. Днём и в роликах Power не работает.
// Движок не правится: подключается после entry-glow.js
(function () {
  'use strict';
  const Engine = window.DefenseEngine3D, Glow = window.EntryGlow;
  if (!Engine || !Glow) return;

  const CFG = {
    max: 640, maxMobile: 220, // обломков сразу на все перехваты; когда места мало, новый перехват даёт меньше искр
    rho0: 1.225, scaleKm: 7.6, g: 9.81,
    aeroLight: 5e-4,          // доля энергии торможения, которая уходит в видимый свет
    aeroMinKmS: 1.0,          // медленнее воздух у обломка уже не светится
    hotColor: [1.0, 0.80, 0.52], coolColor: [1.0, 0.36, 0.10], airColor: [1.0, 0.86, 0.64],
    exposureSec: 0.07,        // смаз за время, которое глаз или камера «держит» свет
    tailM: [1, 260], flameM: [0, 2, 6], flameHalfM: 0.7, // язык пламени: у искры нет, у куска, у крупного остова; полуширина
    corePx: [0.7, 1.7], haloPx: [3, 22], halo: 0.42, // пятно света на экране: кусок в килограммы не может выглядеть как боевая часть (у неё 2,9 и 62)
    nearKm: [0.04, 1.6], nearK: 0.55, // вблизи кусок — горящая точка с хвостом, а не большой шар света
    // spark: [штук], Вт света, жизнь (с); burn: то же для горящих кусков, air — какой доле огня нужен воздух (керосин, бензин — всей; взрывчатка и твёрдое топливо горят и без него);
    // kick — разлёт, м/с; beta — масса на площадь, кг/м²; own — доля обломков перехватчика
    rocket:    { spark: [12, 18], sparkW: [15, 110], sparkSec: [0.4, 1.9], burn: [1, 3], burnW: [30, 160], burnSec: [1.2, 3.5], kick: [50, 330], beta: [18, 120], own: 0.5 },
    uav:       { spark: [9, 14], sparkW: [12, 90], sparkSec: [0.4, 1.6], burn: [2, 4], burnW: [50, 260], burnSec: [2, 6], wreck: [1, 1], wreckW: [250, 600], wreckSec: [12, 30], air: 1, kick: [25, 190], beta: [20, 90], own: 0.35 },
    cruise:    { spark: [10, 16], sparkW: [15, 120], sparkSec: [0.4, 1.8], burn: [3, 5], burnW: [60, 320], burnSec: [2, 6], wreck: [1, 1], wreckW: [350, 800], wreckSec: [10, 26], air: 1, kick: [40, 240], beta: [25, 140], own: 0.35 },
    ballistic: { spark: [14, 20], sparkW: [25, 200], sparkSec: [0.6, 2.6], burn: [5, 9], burnW: [60, 420], burnSec: [1.5, 4.5], air: 0.75, kick: [90, 520], beta: [22, 260], own: 0.3 },
    stage:     { spark: [6, 10], sparkW: [12, 80], sparkSec: [0.4, 1.6], burn: [0, 2], burnW: [20, 90], burnSec: [2, 5], kick: [50, 300], beta: [15, 80], own: 0.5 },
    exo:       { spark: [0, 0], burn: [14, 20], burnW: [0, 0], burnSec: [420, 420], kick: [60, 420], beta: [12, 220], own: 0.2, massKg: 60 }, // в пустоте не горит: светится только при входе
    miss:      { spark: [6, 10], sparkW: [12, 80], sparkSec: [0.4, 1.6], burn: [1, 2], burnW: [25, 120], burnSec: [2, 5], kick: [40, 260], beta: [18, 90], own: 1 }
  };
  window.INTERCEPT_DEBRIS_CONFIG = CFG;

  const rnd = (r) => r[0] + (r[1] - r[0]) * Math.random();
  const rndLow = (r) => r[0] + (r[1] - r[0]) * Math.pow(Math.random(), 2.2); // мелких и тусклых больше, чем крупных
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const ss = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

  class InterceptDebris {
    constructor(e) {
      this.e = e;
      this.max = e.touchUi ? CFG.maxMobile : CFG.max;
      this.glow = new Glow(e, this.max);
      this.glow.mesh.name = 'intercept-debris';
      this.glow.u.uSize.value.set(...CFG.corePx, ...CFG.haloPx);
      this.glow.u.uHalo.value = CFG.halo;
      this.glow.u.uFlame.value = (CFG.flameHalfM / 1000) * window.KM_TO_UNITS;
      this.time = 0;
      this.list = [];
      this.free = [];
      this.d = new THREE.Vector3();
      this.look = { color: [1, 1, 1], trailM: 0 };
    }

    clear() {
      while (this.list.length) this.free.push(this.list.pop());
    }

    // vT, vI — скорости цели и перехватчика, м/с
    spawn(pos, kind, vT, vI) {
      const C = CFG[kind], room = (this.max - this.list.length) / this.max, k = Math.min(1, room * 2);
      const n = (r) => Math.round(rnd(r) * k);
      for (let i = n(C.spark); i > 0; i--) this._one(pos, C, vT, vI, rndLow(C.sparkW), rnd(C.sparkSec), 0);
      for (let i = n(C.burn); i > 0; i--) this._one(pos, C, vT, vI, rndLow(C.burnW), rnd(C.burnSec), 1);
      if (C.wreck) for (let i = Math.round(rnd(C.wreck)); i > 0; i--) this._one(pos, C, vT, vI, rnd(C.wreckW), rnd(C.wreckSec), 2);
    }

    _one(pos, C, vT, vI, watts, life, type) {
      if (this.list.length >= this.max) return;
      const p = this.free.pop() || { pos: new THREE.Vector3(), v: new THREE.Vector3() }, d = this.d;
      do d.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1); while (d.lengthSq() > 1 || d.lengthSq() < 0.02);
      d.normalize();
      const src = type < 2 && Math.random() < C.own ? vI : vT;
      p.v.copy(src || d).multiplyScalar(src ? 0.72 + 0.28 * Math.random() : 0).addScaledVector(d, rndLow(C.kick) * (type === 2 ? 0.25 : 1));
      p.pos.copy(pos);
      p.type = type; p.watts = watts; p.life = life; p.age = 0;
      p.beta = type === 2 ? 130 + 120 * Math.random() : rndLow(C.beta);
      p.mass = type === 0 ? 0.05 + 0.4 * Math.random() : 0.4 + (C.massKg || 5) * Math.pow(Math.random(), 3); // кг
      p.air = C.air || 0;
      p.seed = Math.random() * 100;
      p.aero = 0;
      p.down = 0;
      this.list.push(p);
    }

    step(dt) {
      if (!(dt > 0)) return;
      const M = window.KM_TO_UNITS / 1000;
      this.time = (this.time + dt) % 600;
      for (let i = this.list.length - 1; i >= 0; i--) {
        const p = this.list[i];
        p.age += dt;
        let left = p.down ? 0 : Math.min(dt, 12), light = 0, span = left;
        while (left > 1e-6) {
          const v = p.v.length(), rho = CFG.rho0 * Math.exp(-Math.max(0, p.pos.y / M) / (CFG.scaleKm * 1000)), k = (rho * v) / (2 * p.beta);
          const h = Math.min(left, Math.max(0.02, Math.min(1, 0.25 / Math.max(k, 1e-6)))), f = 1 / (1 + k * h);
          // энергия, потерянная на торможении за шаг, Дж на кг
          if (v > CFG.aeroMinKmS * 1000) light += 0.5 * v * v * (1 - f * f) * ss(CFG.aeroMinKmS * 1000, CFG.aeroMinKmS * 1900, v);
          p.pos.addScaledVector(p.v, 0.5 * (1 + f) * h * M);
          p.v.multiplyScalar(f);
          p.v.y -= CFG.g * h;
          left -= h;
        }
        if (span > 0) p.aero = (light * p.mass * CFG.aeroLight) / span;
        if (!p.down && p.pos.y < 1.5) {
          const gy = this.e.showTerrain3D ? this.e.getTerrainY(p.pos.x, p.pos.z) : 0;
          if (p.pos.y <= gy) { p.pos.y = gy + 0.5 * M; p.v.set(0, 0, 0); p.down = 1; p.aero = 0; p.life = Math.min(p.life, p.age + (p.type === 2 ? 8 : 1.2)); } // упал: догорает на земле
        }
        if (p.age >= p.life) {
          this.list[i] = this.list[this.list.length - 1];
          this.list.pop();
          this.free.push(p);
        }
      }
    }

    draw(night) {
      const g = this.glow, e = this.e, c = e.camera.position, K = window.KM_TO_UNITS, L = this.look;
      g.n = 0;
      if (night > 0.01) for (const p of this.list) {
        const x = p.age / p.life, t = p.age, v = p.v.length(), km = c.distanceTo(p.pos) / K;
        let w = p.watts;
        if (p.type === 0) w *= Math.exp(-3.2 * x) * (1 - x); // остывает
        else {
          const wob = Math.sin(t * 17 + p.seed) * Math.sin(t * 29 + p.seed * 1.7), turn = Math.sin(t * 5.3 + p.seed);
          w *= (0.8 + 0.28 * wob + 0.14 * turn) * (1 - ss(0.62, 1, x)); // огонь мерцает, кусок кувыркается
          if (p.air) w *= 1 - p.air * (1 - Math.exp(-Math.max(0, p.pos.y / K - 8) / CFG.scaleKm)); // выше 8 км пламени не хватает воздуха
        }
        const all = w + p.aero;
        if (!(all > 0.02)) continue;
        const heat = p.type === 0 ? 1 - ss(0, 0.8, x) : 0.55 * (1 - ss(0.5, 1, x)), a = p.aero / all;
        for (let j = 0; j < 3; j++) { const own = CFG.coolColor[j] + (CFG.hotColor[j] - CFG.coolColor[j]) * heat; L.color[j] = own + (CFG.airColor[j] - own) * a; }
        L.trailM = Math.min(CFG.tailM[1], CFG.tailM[0] + CFG.flameM[p.type] * (p.watts > 0 ? Math.min(1, w / p.watts) : 0) + v * CFG.exposureSec * (1 + 1.5 * a));
        if (v > 0.01) this.d.copy(p.v).multiplyScalar(1 / v); else this.d.set(0, -1, 0);
        g._add(p.pos, this.d, all, L, c, CFG.nearK + (1 - CFG.nearK) * ss(CFG.nearKm[0], CFG.nearKm[1], km));
      }
      g.u.uTime.value = this.time;
      g._flush(e, night);
    }
  }
  window.InterceptDebris = InterceptDebris;

  const P = Engine.prototype, of = (e) => e.interceptDebris || (e.interceptDebris = new InterceptDebris(e));
  const night = (e) => (e.dayTime && e._simFxOn() ? e.dayTime.night() : 0);
  // Скорость цели: по её траектории, у ступени и прочих — по направлению и величине, если они есть
  const velT = (e, t, impulse) => {
    if (!t) return null;
    if (t.vel && t.vel.isVector3 && t.currentSpeedKmS === undefined) return t.vel.clone().multiplyScalar(1000 / window.KM_TO_UNITS);
    const s = (t.currentSpeedKmS || 0) * 1000;
    let d = null;
    if (t.target && e._threatPosAt && t.t > 0) d = e._threatPosAt(t, Math.min(1, t.t)).clone().sub(e._threatPosAt(t, Math.max(0, Math.min(1, t.t) - 1e-4)));
    if ((!d || !(d.lengthSq() > 0)) && impulse) d = impulse.clone();
    return d && d.lengthSq() > 0 ? d.normalize().multiplyScalar(s) : null;
  };
  const velI = (ic) => (ic && ic.velDir && ic.velDir.lengthSq() > 0 ? ic.velDir.clone().normalize().multiplyScalar((ic.currentSpeedKmS || 0) * 1000) : null);

  const boom = P._spawnExplosionFX;
  P._spawnExplosionFX = function (pos, colorHex, isMiss, modelType = 'rocket', impulse = null, threat = null, ic = null) {
    boom.apply(this, arguments);
    if (isMiss || !(night(this) > 0.01)) return;
    const km = pos.y / window.KM_TO_UNITS, type = modelType === 'ghadr' ? 'ballistic' : modelType;
    of(this).spawn(pos, type === 'ballistic' && km > 60 ? 'exo' : CFG[type] && type !== 'exo' && type !== 'miss' ? type : 'rocket', velT(this, threat, impulse), velI(ic));
  };
  const miss = P._spawnMissBurst;
  P._spawnMissBurst = function (pos, ic) {
    miss.apply(this, arguments);
    if (night(this) > 0.01 && pos.y / window.KM_TO_UNITS < 60) of(this).spawn(pos, 'miss', null, velI(ic));
  };
  const reset = P._resetAtmoIntercepts;
  P._resetAtmoIntercepts = function () {
    reset.apply(this, arguments);
    if (this.interceptDebris) this.interceptDebris.clear();
  };
  const step = P._updateAtmoIntercepts;
  P._updateAtmoIntercepts = function (simDt) {
    step.apply(this, arguments);
    if (this.interceptDebris) this.interceptDebris.step(simDt);
  };
  const update = P._update;
  P._update = function (dt) {
    of(this); // создаётся сразу: шейдер собирается до первого перехвата
    update.call(this, dt);
    this.interceptDebris.draw(night(this));
  };
})();
