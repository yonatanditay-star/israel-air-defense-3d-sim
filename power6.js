// «Power 6»: «Шахаб-3» без перехвата. Пуск, «медуза» и отделение ступени — те же кадры, что в Power 1 (их ведёт движок).
// Дальше свои: полёт боевой части над атмосферой, горение при входе (warhead-fire.js), падение в Израиле и взрыв с земли.
// Движок не правится: методы дополняются здесь, поэтому файл подключается после engine3d.js и до app.js
(function () {
  'use strict';
  const Engine = window.DefenseEngine3D;
  if (!Engine) return;

  const CFG = {
    target: { lat: 31.62, lon: 34.86, name: 'Открытая местность у Кирьят-Гата' }, // поля, рядом нет застройки
    coastWarp: 150, coastBrakeSec: 0.4, coastDistKm: 0.05, // полёт над атмосферой: темп и дистанция камеры
    jellyfishWarp: 10.5, // «медуза» раскрывается в полтора раза быстрее, чем в Power 1 (там 7)
    separationHoldSec: 1.3, // крупный план отделившейся боевой части, без замедления
    fireAltKm: 57, // здесь появляется огонь; до этой высоты полёт идёт в полном темпе
    fireWarp: [[57, 2.6], [45, 2.2], [30, 1.3], [0, 1.2]], // [высота, км; темп]
    fireDistKm: [[57, 0.034], [45, 0.042], [15, 0.058]],
    cutAltKm: 9, // склейка на камеру у земли
    ground: { distM: 560, heightM: 58, sideRad: 0.5, sideTallRad: 0.2, skyDeg: 25, hitDeg: 8, restDeg: 12, pullM: 170, settleSec: 1.1 },
    hitSlow: 0.4, hitSlowSec: 0.9, // замедление за столько секунд до удара; сразу после удара темп возвращается к 1
    shake: { soundMs: 343, groundMs: 3000, groundDeg: 0.12, waveDeg: 1.5, sec: 2.6 }, // толчок камеры: скорости волны в воздухе и по земле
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
      const down = th.t > 0.5;
      const dx = th.target.x - th.origin.x, dz = th.target.z - th.origin.z, dl = Math.hypot(dx, dz) || 1;
      const hx = dx / dl, hz = dz / dl; // курс постоянный: боевая часть летит в одной плоскости
      const rear = Math.atan2(-hx, -hz);
      const kc = 1 - Math.exp(-P.cfg.camLambda * rdt);
      let warp = 1;
      if (P.phase === 'COAST') {
        warp = CFG.coastWarp;
        if (down) warp = Math.max(CFG.fireWarp[0][1], Math.min(warp, (alt - CFG.fireAltKm) / Math.max(0.2, this.descent) / CFG.coastBrakeSec));
        e._powerAimDist(kc, CFG.coastDistKm);
        // сзади и сверху: за боевой частью видна Земля, а к входу — берег Израиля
        e._powerAimYaw(kc, rear + 0.6, 0.12 + 0.3 * smooth((th.t - 0.35) / 0.4));
        if (down && alt <= CFG.fireAltKm) this._phase(P, 'FIRE');
      } else if (P.phase === 'FIRE') {
        warp = at(CFG.fireWarp, alt);
        e._powerAimDist(kc, at(CFG.fireDistKm, alt));
        const side = smooth((CFG.fireAltKm - alt) / 34); // камера обходит боевую часть и встаёт сбоку
        e._powerAimYaw(kc, rear + 0.6 + 0.8 * side, 0.42 - 0.36 * side);
        if (alt <= CFG.cutAltKm) this._cutToGround(P, hx, hz);
      }
      if (P.phase === 'STRIKE') {
        const left = th.alive ? alt / Math.max(0.3, this.descent) : 0;
        warp = left < CFG.hitSlowSec ? CFG.hitSlow : 1;
        if (!th.alive) this._phase(P, 'BLAST');
      }
      if (P.phase === 'STRIKE' || P.phase === 'BLAST') {
        const hit = P.phase === 'BLAST';
        if (hit) warp = 1;
        const left = hit ? 0 : alt / Math.max(0.3, this.descent);
        const want = hit ? G.hitDeg + (G.restDeg - G.hitDeg) * smooth(P.phaseReal / 12) : G.hitDeg + (G.skyDeg - G.hitDeg) * smooth(left / 2.4);
        this.elev += (want - this.elev) * (1 - Math.exp((-3 / G.settleSec) * rdt));
        this._groundCam(hit ? G.pullM * smooth(P.phaseReal / CFG.blastSec) : 0);
        if (hit && P.phaseReal > CFG.blastSec) return e.stopPower('done');
      }
      const quick = P.phase === 'BLAST' ? 6 : P.phase === 'STRIKE' ? 9 : P.cfg.warpLambda;
      const now = Math.log(Math.max(1e-3, e.timeScale));
      let ts = Math.exp(now + (Math.log(warp) - now) * (1 - Math.exp(-quick * rdt)));
      if (Math.abs(ts - warp) < 0.01) ts = warp;
      e.setTimeScale(P.phase === 'COAST' && down ? Math.min(ts, warp) : ts); // на спуске темп не обгоняет торможение
    }

    _phase(P, name) {
      P.phase = name;
      P.phaseReal = 0;
    }

    // Склейка: камера стоит на земле за точкой падения и смотрит навстречу боевой части
    _cutToGround(P, hx, hz) {
      const e = this.e, G = CFG.ground, th = P.th;
      this._phase(P, 'STRIKE');
      const a = e.camera.aspect < 1 ? G.sideTallRad : G.sideRad, c = Math.cos(a), s = Math.sin(a);
      this.view = { x: hx * c - hz * s, z: hx * s + hz * c, tx: th.target.x, tz: th.target.z };
      this.elev = G.skyDeg;
      e.focusedThreatId = null;
      e._followGlide = null;
      e.setTimeScale(1);
      this._groundCam(0);
    }

    _groundCam(pullM) {
      const e = this.e, G = CFG.ground, V = this.view, M = KM() / 1000, d = (G.distM + pullM) * M;
      if (e.dragMode) return;
      const cx = V.tx + V.x * d, cz = V.tz + V.z * d, el = (this.elev * Math.PI) / 180;
      // высота считается от ближней точки, чтобы отъезд шёл ровно и не повторял каждую кочку
      if (pullM === 0) this.camY = e.getTerrainY(cx, cz) + G.heightM * M;
      const y = Math.max(this.camY + pullM * 0.25 * M, e.getTerrainY(cx, cz) + G.heightM * M);
      for (const c of [e.targetCam, e.camState]) {
        c.yaw = Math.atan2(V.x, V.z);
        c.pitch = -el;
        c.distance = d;
        c.targetX = cx - V.x * Math.cos(el) * d;
        c.targetZ = cz - V.z * Math.cos(el) * d;
        c.targetY = y + Math.sin(el) * d;
      }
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
      if (th && th.alive && P.phase === 'STRIKE') { // с земли видна сама боевая часть, без точки и подписи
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
    return kind === 6 ? { ...base._powerScenario.call(this, 1), kind: 6, cfg: { jellyfishSlowFactor: CFG.jellyfishWarp, separationSlowFactor: 1, separationHoldRealSec: CFG.separationHoldSec } } : base._powerScenario.call(this, kind);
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
    if (P.phase === 'COAST' || P.phase === 'FIRE' || P.phase === 'STRIKE' || P.phase === 'BLAST') return this._power6.update(P, dt, simDt);
    base._updatePower.call(this, dt, simDt);
    if (this._power === P && P.phase === 'SEPARATION_ZOOM' && this.timeScale > 0 && this.timeScale < 1) this.setTimeScale(1); // отделение без замедленной съёмки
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
