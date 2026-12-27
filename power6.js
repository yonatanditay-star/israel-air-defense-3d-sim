// «Power 6»: «Шахаб-3» без перехвата. Пуск, «медуза» и отделение ступени — те же кадры, что в Power 1 (их ведёт движок).
// Дальше свои: полёт боевой части над атмосферой, горение при входе (warhead-fire.js), падение в Израиле и взрыв с земли.
// Движок не правится: методы дополняются здесь, поэтому файл подключается после engine3d.js и до app.js
(function () {
  'use strict';
  const Engine = window.DefenseEngine3D;
  if (!Engine) return;

  const CFG = {
    target: { lat: 31.62, lon: 34.86, name: 'Открытая местность у Кирьят-Гата' }, // поля, рядом нет застройки
    // Вся съёмка одним кадром. Углы камеры — от вида строго сбоку на ракету, в радианах: плюс — отстаёт, минус — обгоняет
    view: { ascent: [-0.45, 0.1], jellyfish: [0, -0.13], separation: [-0.2, 0.0], coast: [-0.4, 0.12], entry: [-0.3, 0.32], fire: [-0.75, 0.02] }, // [поворот, наклон]
    turnOmega: 1.25, zoomOmega: 2.2, // 1/с: плавность поворота и приближения камеры
    climbDistKm: [[79, 0.12], [76, 0.4], [70, 2.5], [62, 10], [52, 14], [42, 10], [34, 3], [28, 0.7], [20, 0.18], [9, 0.15], [3, 0.2], [1.2, 0.6], [0.6, 1.36]], // [высота, км; дистанция камеры, км] до отделения
    climbWarp: [[79.4, 1], [77, 1.6], [66, 9], [56, 10.5], [30, 10.5], [22, 13], [5, 14], [1.4, 8], [0.6, 3]], // [высота, км; темп] до отделения
    separationHoldSec: 1.3, // крупный план отделившейся боевой части, без замедления
    coastWarp: 150, coastBrakeSec: 0.5, coastDistKm: 0.05, // полёт над атмосферой: темп и дистанция камеры
    fireAltKm: 57, // здесь появляется огонь; до этой высоты полёт идёт в полном темпе
    fireWarp: [[57, 2.6], [45, 2.1], [32, 1.4], [22, 1.1], [16, 1], [0, 1]], // [высота, км; темп]
    fireDistKm: [[57, 0.034], [45, 0.042], [22, 0.056]],
    glideKm: [20, 1.2], // между этими высотами камера обгоняет боевую часть и опускается к земле за точкой падения
    ground: { distM: 560, heightM: 58, sideRad: 0.5, sideTallRad: 0.2, hitDeg: 8, restDeg: 12, pullM: 170 },
    panKm: 14, tiltDeg: 19, // с этой высоты взгляд плавно переходит с боевой части на точку падения
    shake: { soundMs: 343, groundMs: 3000, groundDeg: 0.12, waveDeg: 1.0, sec: 2.6 }, // толчок камеры: скорости волны в воздухе и по земле
    blastSec: 22 // сколько снимается взрыв
  };
  window.POWER6_CONFIG = CFG;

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

  // ── Сцена ──
  class Power6 {
    constructor(e) {
      this.e = e;
      e.renderer.compile(e.scene, e.camera); // шейдеры взрыва собираются до пуска, а не в миг удара
    }

    static of(e) { return e._power6 || (e._power6 = new Power6(e)); }

    begin(P) {
      const e = this.e, th = P.th, t = window.latLonToXZ(CFG.target.lat, CFG.target.lon);
      th.target.x = t.x;
      th.target.z = t.z;
      th.target.y = e.getTerrainY(t.x, t.z);
      th.impactArea = CFG.target.name;
      th.openArea = true;
      this.hitAge = -1;
      th.assignedSystem = th.assignedRule = null;
      th.interceptorLaunched = true; // батареи эту цель не берут
      e._preloadLocationTiles(CFG.target.lat, CFG.target.lon, [12, 14, 15, 16], 2);
      this.descent = 0;
      this.cam = null;
      this.view = null;
      this.lastT = 0;
      this.tRate = 0;
    }

    // Шаг сценария после отделения ступени
    update(P, dt, simDt) {
      const e = this.e, th = P.th, U = KM(), G = CFG.ground;
      if (e.timeScale === 0) return;
      const rdt = Math.min(dt, 0.05);
      P.rdt = rdt;
      P.realT += rdt;
      P.phaseReal += rdt;
      if (P.realT > P.cfg.safetyTimeoutSec) return e.stopPower('timeout');
      const alt = th.currentPos ? th.currentPos.y / U : 0;
      if (simDt > 1e-6 && th.alive) {
        const v = (P.prevAlt - alt) / simDt;
        this.descent += (v - this.descent) * Math.min(1, rdt * 6);
        P.prevAlt = alt;
      }
      if (simDt > 1e-6) this.tRate = (th.t - this.lastT) / this.lastSim || 0;
      this.lastT = th.t;
      this.lastSim = simDt;
      const down = th.t > 0.5;
      const dx = th.target.x - th.origin.x, dz = th.target.z - th.origin.z, dl = Math.hypot(dx, dz) || 1;
      const hx = dx / dl, hz = dz / dl; // курс постоянный: боевая часть летит в одной плоскости
      const rear = Math.atan2(-hx, -hz);
      const side = rear - Math.PI / 2;
      const V = CFG.view;
      const aim = (v, km) => this._rig(rdt, side + v[0], v[1], km);
      const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
      let warp = 1;
      if (P.phase === 'COAST') {
        warp = CFG.coastWarp;
        if (down) warp = Math.max(CFG.fireWarp[0][1], Math.min(warp, (alt - CFG.fireAltKm) / Math.max(0.2, this.descent) / CFG.coastBrakeSec));
        aim(mix(V.coast, V.entry, smooth((th.t - 0.35) / 0.4)), CFG.coastDistKm); // к входу камера чуть выше: за боевой частью видна Земля
        if (down && alt <= CFG.fireAltKm) this._phase(P, 'FIRE');
      } else if (P.phase === 'FIRE') {
        warp = at(CFG.fireWarp, alt);
        aim(mix(V.entry, V.fire, smooth((CFG.fireAltKm - alt) / (CFG.fireAltKm - CFG.glideKm[0]))), at(CFG.fireDistKm, alt));
        if (alt <= CFG.glideKm[0]) this._startGlide(P, hx, hz);
      } else if (P.phase === 'GLIDE' && th.alive) {
        warp = at(CFG.fireWarp, alt);
        this._glide(P, alt, simDt);
      }
      if ((P.phase === 'GLIDE' || P.phase === 'STRIKE') && !th.alive) this._phase(P, 'BLAST');
      if (P.phase === 'STRIKE' || P.phase === 'BLAST') {
        const hit = P.phase === 'BLAST';
        if (hit) { // взгляд медленно поднимается вслед за облаком
          const rest = Math.atan2(this.view.x, this.view.z), f = 1 - Math.exp(-2.5 * rdt);
          this.az += Math.atan2(Math.sin(rest - this.az), Math.cos(rest - this.az)) * f;
          this.elev += (G.hitDeg + (G.restDeg - G.hitDeg) * smooth(P.phaseReal / 12) - this.elev) * f;
        } else {
          this.pos.copy(this.ground);
          this._look(P, this._nextPos(th, simDt), alt);
        }
        this._groundCam(hit ? G.pullM * smooth(P.phaseReal / CFG.blastSec) : 0);
        if (hit && P.phaseReal > CFG.blastSec) return e.stopPower('done');
      }
      const now = Math.log(Math.max(1e-3, e.timeScale));
      let ts = Math.exp(now + (Math.log(warp) - now) * (1 - Math.exp(-P.cfg.warpLambda * rdt)));
      if (Math.abs(ts - warp) < 0.01) ts = warp;
      e.setTimeScale(P.phase === 'COAST' && down ? Math.min(ts, warp) : ts); // на спуске темп не обгоняет торможение
    }

    _phase(P, name) {
      P.phase = name;
      P.phaseReal = 0;
    }

    // Подъём, «медуза» и отделение: события ведёт движок, камера и темп здесь свои — без рывков между фазами
    climb(P, before) {
      const e = this.e, th = P.th, V = CFG.view, rdt = P.rdt, alt = th.currentPos.y / KM();
      Object.assign(e.targetCam, before.cam);
      const side = Math.atan2(th.origin.x - th.target.x, th.origin.z - th.target.z) - Math.PI / 2;
      const a = smooth((alt - 14) / 26), b = smooth((alt - 60) / 18);
      const v = [0, 1].map((i) => V.ascent[i] + (V.jellyfish[i] - V.ascent[i]) * a + (V.separation[i] - V.jellyfish[i]) * b);
      this._rig(rdt, side + v[0], v[1], th.stageSeparated ? 0.12 : at(CFG.climbDistKm, alt));
      const now = Math.log(Math.max(1e-3, before.ts)), warp = th.stageSeparated ? 1 : at(CFG.climbWarp, alt);
      e.setTimeScale(Math.exp(now + (Math.log(warp) - now) * (1 - Math.exp(-5 * rdt))));
    }

    // Камера вокруг боевой части: поворот, наклон и логарифм дистанции — пружины, скорость нигде не рвётся
    _rig(rdt, yaw, pitch, km) {
      const e = this.e, tc = e.targetCam, cs = e.camState;
      if (e.dragMode || rdt <= 0) return;
      const c = this.cam || (this.cam = { yaw: cs.yaw, pitch: cs.pitch, ld: Math.log(cs.distance), vy: 0, vp: 0, vd: this.pullRate || 0 });
      const step = (x, v, to, w) => { // точное решение критически затухающей пружины: не зависит от частоты кадров
        const d = x - to, k = Math.exp(-w * rdt), t = (v + w * d) * rdt;
        return [to + (d + t) * k, (v - w * t) * k];
      };
      const near = c.yaw + Math.atan2(Math.sin(yaw - c.yaw), Math.cos(yaw - c.yaw)); // ближайшим путём
      [c.yaw, c.vy] = step(c.yaw, c.vy, near, CFG.turnOmega);
      [c.pitch, c.vp] = step(c.pitch, c.vp, pitch, CFG.turnOmega);
      [c.ld, c.vd] = step(c.ld, c.vd, Math.log(km * KM()), CFG.zoomOmega);
      this._setOrbit(c.yaw, c.pitch, Math.exp(c.ld));
    }

    _setOrbit(yaw, pitch, distance) {
      for (const c of [this.e.targetCam, this.e.camState]) { c.yaw = yaw; c.pitch = pitch; c.distance = distance; }
    }

    // Где боевая часть окажется в этом кадре: сценарий считается до шага симуляции
    _nextPos(th, simDt) {
      return this.e._threatPosAt(th, Math.min(1, th.t + this.tRate * simDt));
    }

    // Камера уходит вперёд боевой части к точке съёмки на земле, не отрывая от неё взгляда
    _startGlide(P, hx, hz) {
      const e = this.e, G = CFG.ground, th = P.th, M = KM() / 1000;
      this._phase(P, 'GLIDE');
      const a = e.camera.aspect < 1 ? G.sideTallRad : G.sideRad, c = Math.cos(a), s = Math.sin(a);
      this.view = { x: hx * c + hz * s, z: hz * c - hx * s, tx: th.target.x, tz: th.target.z };
      const V = this.view, d = G.distM * M, x = V.tx + V.x * d, z = V.tz + V.z * d;
      this.ground = new THREE.Vector3(x, e.getTerrainY(x, z) + G.heightM * M, z);
      const o = this.cam;
      this.from = new THREE.Vector3(Math.sin(o.yaw) * Math.cos(o.pitch), Math.sin(o.pitch), Math.cos(o.yaw) * Math.cos(o.pitch));
      this.fromLd = o.ld;
      this.pos = new THREE.Vector3();
      this.az = o.yaw;
      this.elev = (-o.pitch * 180) / Math.PI;
    }

    _glide(P, alt, simDt) {
      const e = this.e, [top, low] = CFG.glideKm, th = P.th;
      if (e.dragMode) return;
      const u = Math.max(0, Math.min(1, (top - alt) / (top - low)));
      const ease = (x) => x * x * x * (x * (x * 6 - 15) + 10), k = ease(u), kd = ease(u * u); // сначала разворот, отрыв позже: боевая часть дольше остаётся крупной
      const at0 = this._nextPos(th, simDt), to = this.ground.clone().sub(at0), far = to.length();
      to.divideScalar(far);
      const w = Math.acos(Math.max(-1, Math.min(1, this.from.dot(to)))), sw = Math.sin(w);
      const dir = sw < 1e-4 ? to : this.from.clone().multiplyScalar(Math.sin((1 - k) * w) / sw).addScaledVector(to, Math.sin(k * w) / sw);
      const d = Math.exp(this.fromLd + (Math.log(far) - this.fromLd) * kd), near = 0.4 * KM();
      this._setOrbit(Math.atan2(dir.x, dir.z), Math.asin(dir.y), Math.min(d, near));
      if (alt < CFG.panKm) {
        this.pos.copy(at0).addScaledVector(dir, d);
        this._look(P, at0, alt);
        this._place(near);
      } else if (d > near) { // точка взгляда держится близко к камере: от далёкой движок поднимает камеру над рельефом
        e.focusedThreatId = null;
        e._followGlide = null;
        const p = at0.clone().addScaledVector(dir, d - near);
        for (const c of [e.targetCam, e.camState]) { c.targetX = p.x; c.targetY = p.y; c.targetZ = p.z; }
      }
      if (u === 1) this._phase(P, 'STRIKE');
    }

    // Взгляд: за боевой частью, к удару — на точку падения
    _look(P, target, alt) {
      const V = this.view, rest = Math.atan2(V.x, V.z), to = this.pos.clone().sub(target).normalize();
      const x = Math.min(1, (1 - alt / CFG.panKm) * 1.06), k = smooth(x) * x;
      const az = Math.atan2(to.x, to.z), el = (-Math.asin(to.y) * 180) / Math.PI;
      this.az = az + Math.atan2(Math.sin(rest - az), Math.cos(rest - az)) * k;
      const off = (el - CFG.ground.hitDeg) * k;
      this.elev = el - (off > 0 ? CFG.tiltDeg * Math.tanh(off / CFG.tiltDeg) : off); // боевая часть не уходит за верх кадра
    }

    // Камера в точке pos смотрит по азимуту az и углу места elev; d — отступ точки взгляда
    _place(d) {
      const e = this.e, el = (this.elev * Math.PI) / 180, p = this.pos;
      if (e.dragMode) return;
      e.focusedThreatId = null;
      e._followGlide = null;
      this._setOrbit(this.az, -el, d);
      for (const c of [e.targetCam, e.camState]) {
        c.targetX = p.x - Math.sin(this.az) * Math.cos(el) * d;
        c.targetZ = p.z - Math.cos(this.az) * Math.cos(el) * d;
        c.targetY = p.y + Math.sin(el) * d;
      }
    }

    _groundCam(pullM) {
      const e = this.e, G = CFG.ground, V = this.view, M = KM() / 1000, d = (G.distM + pullM) * M;
      const cx = V.tx + V.x * d, cz = V.tz + V.z * d;
      // высота считается от ближней точки, чтобы отъезд шёл ровно и не повторял каждую кочку
      const y = Math.max(this.ground.y + pullM * 0.25 * M, e.getTerrainY(cx, cz) + G.heightM * M);
      this.pos.set(cx, y, cz);
      this._place(d);
    }

    // Боевая часть достигла земли
    impact(pos, th) {
      const e = this.e, h = (x, z) => (e.showTerrain3D ? e.getTerrainY(x, z) : 0), step = 0.0022;
      if (e.plumeAudio) e.plumeAudio.kill(th, pos.x, pos.y, pos.z);
      e.ballisticExplosion.spawn(pos.x, h(pos.x, pos.z) + 0.0017, pos.z, th.target.x - th.origin.x, th.target.z - th.origin.z,
        (h(pos.x + step, pos.z) - h(pos.x - step, pos.z)) / (2 * step), (h(pos.x, pos.z + step) - h(pos.x, pos.z - step)) / (2 * step), h);
      const distM = (e.camera.position.distanceTo(pos) / KM()) * 1000;
      if (e.soundEnabled && e.ballisticImpactAudio) e.ballisticImpactAudio.emit(pos.x, pos.y, pos.z, distM);
      this.hitAge = 0;
      this.hitDistM = distM;
    }

    // Камера вздрагивает как на настоящей съёмке: по земле толчок приходит почти сразу и слабый, а с ударной волной,
    // одновременно с грохотом, — резкий рывок, который гаснет за пару секунд
    _shake(simDt) {
      if (this.hitAge < 0) return;
      this.hitAge += simDt;
      const S = CFG.shake, t = this.hitAge, wave = t - this.hitDistM / S.soundMs, ground = t - this.hitDistM / S.groundMs;
      if (wave > S.sec) { this.hitAge = -1; return; }
      if (simDt <= 0) return;
      let a = ground > 0 ? S.groundDeg * Math.min(1, ground / 0.08) * Math.exp(-ground * 1.6) : 0;
      if (wave > 0) a += S.waveDeg * Math.min(1, wave / 0.03) * Math.exp((-wave * 4) / S.sec);
      a *= Math.PI / 180;
      const w = 2 * Math.PI, c = this.e.camera;
      c.rotateX(a * (0.62 * Math.sin(w * 7.3 * t) + 0.38 * Math.sin(w * 12.7 * t + 1.1)));
      c.rotateY(a * 0.7 * (0.6 * Math.sin(w * 5.9 * t + 0.6) + 0.4 * Math.sin(w * 11.3 * t + 2.3)));
      c.rotateZ(a * 0.45 * Math.sin(w * 4.7 * t + 1.9));
      c.updateMatrixWorld();
    }

    // Каждый кадр после движка: камера уже поставлена
    frame(dt) {
      const e = this.e, simDt = dt * (e.timeScale === 0 ? 0 : e.currentEffectiveScale || 0);
      this._shake(simDt);
      const P = e.powerRunning && e._power && e._power.kind === 6 ? e._power : null, th = P && P.th;
      if (th && th.alive && (P.phase === 'GLIDE' || P.phase === 'STRIKE')) { // с земли видна сама боевая часть, без точки и подписи
        th.dot.visible = th.tag.visible = false;
        th.mesh.visible = true;
      }
    }

    reset() {
      this.hitAge = -1;
    }
  }

  // ── Подключение к движку: всё, кроме kind 6, идёт прежним путём ──
  const base = {};
  const wrap = (name, fn) => { base[name] = Engine.prototype[name]; Engine.prototype[name] = fn; };

  wrap('_powerScenario', function (kind) {
    return kind === 6 ? { ...base._powerScenario.call(this, 1), kind: 6, cfg: { separationHoldRealSec: CFG.separationHoldSec } } : base._powerScenario.call(this, kind);
  });
  wrap('startPower', function (onState, kind = 1) {
    if (kind !== 6 || this.powerRunning) return base.startPower.call(this, onState, kind);
    Power6.of(this);
    base.startPower.call(this, onState, 6);
    if (this.powerRunning) this._power6.begin(this._power);
  });
  wrap('_updatePower', function (dt, simDt) {
    const P = this._power;
    if (!P || P.kind !== 6) return base._updatePower.call(this, dt, simDt);
    if (P.phase === 'COAST' || P.phase === 'FIRE' || P.phase === 'GLIDE' || P.phase === 'STRIKE' || P.phase === 'BLAST') return this._power6.update(P, dt, simDt);
    const before = { cam: { ...this.targetCam }, ts: this.timeScale };
    base._updatePower.call(this, dt, simDt);
    if (this._power === P && before.ts > 0) {
      if (P.phase !== 'LAUNCH_CLOSEUP') this._power6.climb(P, before);
      else if (P.rdt > 0) this._power6.pullRate = Math.log(this.targetCam.distance / before.cam.distance) / P.rdt;
    }
    if (this._power === P && P.phase === 'INTERCEPT_CRUISE_WARP') this._power6._phase(P, 'COAST'); // вместо перехвата — полёт дальше
  });
  wrap('_spawnExplosionFX', function (pos, colorHex, isMiss, modelType, impulse, threat, ic) {
    const P = this.powerRunning ? this._power : null;
    if (P && P.kind === 6 && isMiss && threat === P.th && this.ballisticExplosion) return this._power6.impact(pos, threat);
    return base._spawnExplosionFX.call(this, pos, colorHex, isMiss, modelType, impulse, threat, ic);
  });
  wrap('_update', function (dt) {
    base._update.call(this, dt);
    if (this._power6) this._power6.frame(dt);
  });
  wrap('clearSimulation', function () {
    base.clearSimulation.call(this);
    if (this._power6) this._power6.reset();
  });
})();
