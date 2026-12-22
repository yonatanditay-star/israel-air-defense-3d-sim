// «Power 4»: дневной залп над Хайфой. Только оркестровка штатных систем: две батареи «Железного купола»,
// пусковые РСЗО на севере, штатные пуски, перехваты, дым, эффекты и звук. Здесь задаются лишь точки, времена и камера.
(function () {
  'use strict';

  const CFG = {
    batteries: [
      { name: 'Akko', lat: 32.922, lon: 35.082 },
      { name: 'Krayot', lat: 32.824, lon: 35.043 } // 600 м от камеры: звук пуска идёт ~2 с
    ],
    // РСЗО с юга Ливана, заход с северо-востока: дуги видны сбоку, а не вертикальными палками
    launchers: [
      { lat: 33.080, lon: 35.330, target: [32.925, 35.085] },
      { lat: 33.040, lon: 35.390, target: [32.828, 35.048] },
      { lat: 33.100, lon: 35.300, target: [32.915, 35.095] },
      { lat: 33.055, lon: 35.370, target: [32.835, 35.055] }
    ],
    endSec: 72, // последние хлопки уже дошли: сцена завершается сама, батареи и настройки возвращаются
    preRollSec: 67, // тихий прогрев: летят только угрозы, перехватчики ждут на земле
    // [секунда пуска ракеты, номер пусковой, секунда показа, с которой её можно сбивать, высота встречи в км]
    salvo: [
      // темп подобран так, чтобы и звук последних дальних перехватов (до 50 с пути) пришёл до 70-й секунды
      [-67, 1, 0.8, 5.2], [-61, 3, 4.0, 4.6], [-56, 1, 8.5, 5.6], [-50, 3, 13, 4.8], [-43, 1, 18, 5.4], [-37, 3, 23, 4.5],
      [-46, 0, 0.6, 5.0], [-45, 2, 1.6, 4.4], [-43.5, 0, 2.8, 5.4], [-42.5, 2, 4.0, 4.7], [-41.5, 0, 5.4, 5.2], [-40.5, 2, 6.8, 4.9]
    ],
    observer: { lat: 32.8208, lon: 35.0379, altM: 215 }, // рядом с ближней батареей
    // ракурсы: [секунда, курс по компасу, угол взгляда вверх]; между соседними — плавный переход
    // Режиссура с одного места. 1) Первую ракету ближней батареи камера ведёт от пуска до перехвата.
    // 2) Уходит на общий вид с землёй и заливом (cam.keys) не меньше чем на restSec. 3) Ненадолго приближается к очередному
    // перехвату (до цели осталось visitKm), держит облачко holdSec и снова уходит на общий вид
    follow: { holdSec: 2, restSec: 7, visitKm: 5, speed: 3.2, visitSpeed: 1.7, returnSpeed: 1.0, minPitch: 12, maxPitch: 29, firstPitch: 46,
      nearKm: 3, nearFov: 46, farFov: 38, zoomRate: 1.1 }, // углы обзора крупных планов: ближняя батарея и дальняя
    // камера вздрагивает, когда до неё доходит звук перехвата: amp градусов на refKm и ближе, дальше слабее
    jolt: { amp: 0.8, refKm: 4, pow: 1.3, hz: 6.5, decay: 3.2 },
    // Только для съёмки: сцена стоит, пока карта не загрузится и кадры не пойдут ровно, но не дольше maxSec.
    // 0 — в симуляторе сценарий начинается сразу по нажатию
    ready: { minSec: 1, maxSec: 0, steadyFrames: 30, frameSec: 0.03 },
    // вертикальный кадр (9:16): обе батареи помещаются по ширине, взгляд держится между ними
    tall: { fovDeg: 78, nearFov: 68, farFov: 62, head: 39.5, pitchAdd: 9 },
    cam: { keys: [[0, 48, 12.5], [5, 48, 12.5], [11, 46, 18], [17, 38, 16], [24, 44, 19], [34, 44, 19], [48, 40, 15], [70, 44, 16]], fovDeg: 54 },
    arc: { arc: 0.02, sBend: 0, follow: 0.12 }, // дуга «Тамира» только на время сценария (штатные 0.06, 0.016 и 1)
    smokeRag: 0.22, // след «Тамира» штатный, только ровнее: без сгустков вдоль дуги (штатная рваность 0.6)
    shake: 0.22 // «ручное» микродрожание камеры, градусы (0 — выключить)
  };
  window.POWER4_CONFIG = CFG;

  const D2R = Math.PI / 180;
  const MOVE_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyC', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Equal', 'Minus', 'NumpadAdd', 'NumpadSubtract'];

  class Power4Director {
    constructor(engine) {
      this.e = engine;
      this.active = false;
      this._obs = new THREE.Vector3();
      this.wrote = { yaw: 0, pitch: 0, distance: 0 };
    }

    start(opts = {}) {
      const e = this.e;
      this.autoCam = opts.autoCamera !== false;
      this.saved = {
        cam: { ...e.targetCam }, state: { ...e.camState }, rotate: e.autoRotate, cine: e.cinematicIntercept,
        layers: { ...e.visibleLayers }, selected: e.selectedSystemId, sound: e.soundEnabled, dots: e.showDots
      };
      e.autoRotate = false;
      this.savedArc = { ...window.TAMIR_ARC_CONFIG };
      Object.assign(window.TAMIR_ARC_CONFIG, CFG.arc);
      this.savedRag = window.SOLID_PLUME_KINDS.tamir.rag;
      window.SOLID_PLUME_KINDS.tamir.rag = CFG.smokeRag;
      e.cancelPlacementMode(); // незаконченное размещение «Шаг 1/2» и значки на карте в кадр не идут
      this.savedMarks = [e.showBatteryMarkers, e.showThreatLauncherMarkers];
      e.setShowBatteryMarkers(false);
      e.setShowThreatLauncherMarkers(false);
      // что было в сцене до сценария: всё добавленное им потом освобождается
      this.before = new Set();
      e.scene.traverse((o) => { if (o.geometry) this.before.add(o.geometry); });
      this.savedFov = e.camera.fov;
      e.camera.fov = e.camera.aspect < 1 ? CFG.tall.fovDeg : CFG.cam.fovDeg;
      e.camera.updateProjectionMatrix();
      e.cinematicIntercept = false; // без замедлений и подлёта камеры: идёт обычный темп
      e.unfollowThreat();
      e.setShowDots(false); // штатный тумблер «маркеры целей»: на кадре только ракеты и дым
      // чужие батареи на время сценария молчат, в бою только две хайфские
      Object.keys(e.visibleLayers).forEach((id) => { e.visibleLayers[id] = false; });
      this.systemIds = CFG.batteries.map((b) => e.addDefenseSystem('iron-dome', b.lat, b.lon).id);
      this.launchers = CFG.launchers.map((l) => {
        const launcher = e._createMlrsLauncherAt(l.lat, l.lon);
        launcher.targetLatLon = l.target.slice();
        launcher.targetName = 'Хайфа';
        return launcher;
      });
      // сектор каждой пусковой — батарея, ближайшая к месту падения её ракет: Акко не стреляет через залив
      const near = (q) => {
        const km = CFG.batteries.map((c) => Math.hypot((c.lat - q[0]) * 111.2, (c.lon - q[1]) * 93.4));
        return this.systemIds[km.indexOf(Math.min(...km))];
      };
      this.plan = CFG.salvo.map((r) => ({ t: r[0], launcher: this.launchers[r[1]], release: r[2], altKm: r[3], sector: near(CFG.launchers[r[1]].target) })).sort((x, y) => x.t - y.t);
      this.held = [];
      this.next = 0;

      const p = window.latLonToXZ(CFG.observer.lat, CFG.observer.lon);
      this._obs.set(p.x, Math.max(e.getTerrainY(p.x, p.z) + 0.02 * window.KM_TO_UNITS, (CFG.observer.altM / 1000) * window.KM_TO_UNITS), p.z);
      this.active = true;
      this.t = -CFG.preRollSec;

      // прогрев: та же симуляция тем же шагом, только без звука и без показа кадров
      e.soundEnabled = false;
      this.warming = true;
      for (let i = 0, steps = Math.round(CFG.preRollSec / 0.05); i < steps; i++) e._update(0.05);
      e.soundEnabled = this.saved.sound;
      this.warming = false;
      // всё, что накопилось за прогрев, гасится: при нажатии кнопки ничего старого не играет
      if (e.plumeAudio) e.plumeAudio.clear();
      if (e.interceptAudio) e.interceptAudio.clear();

      this.t = 0;
      this.camT = 0;
      this.track = null;
      this.shots = 0;
      this.restAt = 0;
      this.hold = this.vh = this.vp = 0;
      this.lookH = this.lookP = NaN;
      this.joltA = 0;
      this.joltT = 0;
      if (e.interceptAudio) e.interceptAudio.onArrive = this._onBoom || (this._onBoom = (km) => {
        const J = CFG.jolt;
        this.joltA = Math.min(J.amp * 1.3, this.joltA * Math.exp(-this.joltT * J.decay) + J.amp * Math.min(1, Math.pow(J.refKm / Math.max(0.1, km), J.pow)));
        this.joltT = 0;
      });
      this._placeCamera(0, true);
      this._fillMap();
      this.waiting = CFG.ready.maxSec > 0;
      this.waitT0 = this.waitLast = performance.now();
      this.steady = 0;
    }

    // Карта этого места уже в кэше (preload), поэтому ставится целиком до первого кадра, а не кусками на глазах
    _fillMap() {
      const e = this.e, t0 = performance.now();
      e._updateDynamicTiles(e.camState.distance);
      while (e._tileJobs.length && performance.now() - t0 < 600) e._runTileJobs();
      for (const g of [e.midBaseGroup, e.dynamicBaseGroup, e.detailBaseGroup]) {
        for (const m of g.children) {
          const u = m.material && m.material.userData;
          if (u && u.loaded) m.material.opacity = u.targetOpacity;
        }
      }
      // куски прежнего вида убираются сразу, а не после первых кадров сцены
      e._cleanupRetiredTiles(e.detailTiles, e.detailBaseGroup, null);
      e._cleanupRetiredTiles(e.dynamicTiles, e.dynamicBaseGroup, e.dynamicLabelGroup);
      e._cleanupRetiredTiles(e.midTiles, e.midBaseGroup, null);
    }

    // Фоновая загрузка карты вокруг смотровой точки вскоре после открытия страницы, позади видимых кусков
    static preload(e) {
      const O = CFG.observer;
      // те же слои, что движок кладёт под этот взгляд: вокруг точки и дальним конусом вперёд
      for (const [z, core, fwd] of e.touchUi ? [[10, 4, 9], [12, 4, 11]] : [[10, 5, 12], [12, 6, 15]]) {
        const c = window.latLonToTile(O.lat, O.lon, z);
        for (let dx = -fwd; dx <= fwd; dx++) {
          for (let dy = -fwd; dy <= fwd; dy++) {
            const d = Math.hypot(dx, dy);
            if (d > fwd + 1 || (d > core + 1 && (dx - dy) / d < 0)) continue; // вперёд — на северо-восток
            const b = window.tileToLatLonBounds(z, c.tx + dx, c.ty + dy);
            e._preloadLocationTiles((b.latTop + b.latBottom) / 2, (b.lonLeft + b.lonRight) / 2, [z], 0);
          }
        }
      }
      e._preloadLocationTiles(O.lat, O.lon, [14], 3);
      // чёткий слой движок кладёт в ~4,8 км перед камерой: туда, куда она посмотрит за сцену
      for (const h of [15, 30, 45, 60]) {
        e._preloadLocationTiles(O.lat + (Math.cos(h * D2R) * 4.8) / 111.2, O.lon + (Math.sin(h * D2R) * 4.8) / 93.4, [14], 3);
      }
    }

    // Карта на месте: очередь загрузки пуста, все нужные куски проявились, кадры идут без задержек
    _ready() {
      const e = this.e, R = CFG.ready, now = performance.now(), sec = (now - this.waitT0) / 1000;
      this.steady = now - this.waitLast < R.frameSec * 1000 ? this.steady + 1 : 0;
      this.waitLast = now;
      if (sec > R.maxSec) return true;
      if (sec < R.minSec || this.steady < R.steadyFrames || e._tileJobs.length) return false;
      for (const g of [e.midBaseGroup, e.dynamicBaseGroup, e.detailBaseGroup]) {
        for (const m of g.children) {
          const u = m.material && m.material.userData;
          if (u && !u.failed && !(u.loaded && m.material.opacity >= u.targetOpacity - 0.01)) return false;
        }
      }
      return true;
    }

    update(simDt) {
      const e = this.e;
      if (this.waiting) {
        this.waiting = !this._ready();
        if (this.autoCam) this._placeCamera(0, false);
        return;
      }
      this.t += simDt;
      while (this.next < this.plan.length && this.plan[this.next].t <= this.t) {
        const first = e.threats.length;
        const job = this.plan[this.next++];
        e.launchThreat('rocket', 0, false, null, job.launcher);
        // без стартового дыма вражеских ракет: вдали он висел на горизонте оборванными «палками»
        for (let i = first; i < e.threats.length; i++) {
          const th = e.threats[i];
          th.noSmoke = true;
          th.lastBmcCheckSim = Infinity; // батарея пока не берёт цель: пуск строго в свой момент показа
          th.sectorSystemId = job.sector;
          th.interceptAltKm = job.altKm;
          th.releaseAt = job.release;
          this.held.push(th);
        }
      }
      if (!this.warming) {
        for (let i = 0; i < this.held.length; i++) {
          const th = this.held[i];
          if (th.lastBmcCheckSim === Infinity && this.t >= th.releaseAt) th.lastBmcCheckSim = -1;
        }
      }
      if (!this.warming && this.t >= CFG.endSec) {
        e.stopPower4(true);
        return;
      }
      if (this.autoCam && !this.warming) this._placeCamera(this.t, false);
    }

    _placeCamera(t, first) {
      const e = this.e;
      const tc = e.targetCam;
      const w = this.wrote;
      // пользователь повернул или сдвинул камеру — автокамера отключается, сцена идёт дальше
      if (!first) {
        const dy = Math.atan2(Math.sin(tc.yaw - w.yaw), Math.cos(tc.yaw - w.yaw));
        if (tc !== this.tcRef || !e._lookOn || MOVE_KEYS.some((k) => e.keys.has(k)) || Math.abs(dy) > 0.0025 || Math.abs(tc.pitch - w.pitch) > 0.0025 || Math.abs(tc.distance - w.distance) > 0.02) {
          this.autoCam = false;
          return;
        }
      }
      const K = CFG.cam.keys;
      let i = 0;
      while (i < K.length - 2 && t >= K[i + 1][0]) i++;
      const u = Math.min(1, Math.max(0, (t - K[i][0]) / (K[i + 1][0] - K[i][0])));
      const s = u * u * u * (u * (u * 6 - 15) + 10);
      const A = e.dragMode ? 0 : CFG.shake;
      let head = K[i][1] + (K[i + 1][1] - K[i][1]) * s + A * (Math.sin(t * 2.1) * 0.7 + Math.sin(t * 5.3 + 1) * 0.3);
      let pitch = K[i][2] + (K[i + 1][2] - K[i][2]) * s + A * (Math.sin(t * 2.7 + 2) * 0.6 + Math.sin(t * 6.9) * 0.4);
      const tall = e.camera.aspect < 1;
      if (tall) {
        head = CFG.tall.head + (head - 44) * 0.3;
        pitch += CFG.tall.pitchAdd;
      }
      this._follow(t, head, pitch, tall ? CFG.tall : null);
      const J = CFG.jolt, kick = this.joltA * Math.exp(-this.joltT * J.decay), ph = this.joltT * J.hz * Math.PI * 2;
      head = this.lookH + kick * 0.6 * Math.sin(ph * 0.83 + 0.4);
      pitch = this.lookP + kick * Math.cos(ph);
      // камера движка смотрит в (−sin yaw·cos p, −sin p, −cos yaw·cos p)
      let yaw = Math.atan2(-Math.sin(head * D2R), Math.cos(head * D2R));
      yaw += Math.round((e.camState.yaw - yaw) / (Math.PI * 2)) * Math.PI * 2;
      e._lookP.copy(this._obs);
      e._lookOn = true;
      e._lookTC = tc;
      this.tcRef = tc;
      tc.yaw = e.camState.yaw = yaw;
      tc.pitch = e.camState.pitch = -pitch * D2R;
      tc.distance = e.camState.distance = 1.2;
      e._applyLookAnchor(tc);
      e._applyLookAnchor(e.camState);
      w.yaw = tc.yaw; w.pitch = tc.pitch; w.distance = tc.distance;
      if (first) {
        e.camera.position.copy(this._obs);
        e.camera.lookAt(tc.targetX, tc.targetY, tc.targetZ);
      }
    }

    // Куда смотреть: на ракету ближней батареи, а без неё — общий вид. Плавно, как рука оператора; без аллокаций
    _follow(t, head, pitch, tall) {
      const e = this.e, F = CFG.follow, near = this.systemIds[1];
      const dt = Math.min(0.1, Math.max(0, t - this.camT));
      this.camT = t;
      this.joltT += dt;
      const cur = this.track;
      if (cur) {
        if (!cur.alive && (this.hold += dt) > F.holdSec) {
          this.track = null;
          this.restAt = t;
        }
      } else if (!this.shots || t - this.restAt > F.restSec) {
        for (let i = 0; i < e.interceptors.length && !this.track; i++) {
          const ic = e.interceptors[i], q = ic.threat && ic.threat.currentPos;
          if (!ic.alive || !ic.system || !q) continue;
          if (this.shots ? q.distanceTo(ic.pos) < F.visitKm * window.KM_TO_UNITS : ic.system.id === near) {
            this.track = ic;
            this.shots++;
            this.hold = 0;
          }
        }
      }

      let w = F.returnSpeed, fov = tall ? tall.fovDeg : CFG.cam.fovDeg;
      const nearFov = tall ? tall.nearFov : F.nearFov, farFov = tall ? tall.farFov : F.farFov;
      if (this.track) {
        const ic = this.track, p = ic.pos, q = ic.threat && ic.threat.currentPos, visit = this.shots > 1;
        const dx = p.x - this._obs.x, dy = p.y - this._obs.y, dz = p.z - this._obs.z;
        const base = head, az = Math.atan2(dx, -dz) / D2R;
        head = base + (((az - base + 540) % 360) + 360) % 360 - 180;
        if (visit || !ic.alive || (q && ic.elapsedSim > 4 && q.distanceTo(p) < F.nearKm * window.KM_TO_UNITS)) fov = ic.system.id === near ? nearFov : farFov;
        const elev = Math.atan2(dy, Math.hypot(dx, dz)) / D2R;
        // первая ракета — в верхней трети кадра с хвостом под ней; дальше взгляд не выше maxPitch, чтобы были видны шлейфы и земля
        pitch = Math.max(F.minPitch, Math.min(visit ? F.maxPitch : F.firstPitch, elev - e.camera.fov * (visit ? 0.2 : 0.24)));
        w = visit ? F.visitSpeed : F.speed;
      }
      if (!(this.lookH === this.lookH)) { this.lookH = head; this.lookP = pitch; }
      // пружина с критическим затуханием: разгон и остановка взгляда без рывков
      const n = 4, h = dt / n;
      for (let i = 0; i < n; i++) {
        this.vh += (w * w * (head - this.lookH) - 2 * w * this.vh) * h;
        this.vp += (w * w * (pitch - this.lookP) - 2 * w * this.vp) * h;
        this.lookH += this.vh * h;
        this.lookP += this.vp * h;
      }
      if (t > CFG.endSec - 4) fov = this.savedFov; // к концу угол обзора плавно возвращается к обычному
      const c = e.camera, df = fov - c.fov;
      if (Math.abs(df) > 0.01) {
        c.fov += df * (1 - Math.exp(-dt * F.zoomRate));
        c.updateProjectionMatrix();
      }
    }

    stop(keepCamera = false) {
      if (!this.active) return;
      this.active = this.waiting = false;
      const e = this.e, S = this.saved;
      const added = new Set();
      e.scene.traverse((o) => { if (o.geometry && !this.before.has(o.geometry)) added.add(o.geometry); });
      this.systemIds.forEach((id) => e.removeDefenseSystem(id));
      this.launchers.forEach((l) => e.removeThreatLauncher(l.id));
      Object.keys(S.layers).forEach((id) => { if (id in e.visibleLayers) e.visibleLayers[id] = S.layers[id]; });
      e.selectedSystemId = S.selected;
      e._updateDomeHighlight();
      if (e.callbacks.onSystemsChange) e.callbacks.onSystemsChange([...e.systems]);
      e.scene.traverse((o) => { if (o.geometry) added.delete(o.geometry); });
      added.forEach((g) => g.dispose()); // геометрия снятых батарей и пусковых не копится в видеопамяти
      this.before = null;
      window.SOLID_PLUME_KINDS.tamir.rag = this.savedRag;
      e.setShowBatteryMarkers(this.savedMarks[0]);
      e.setShowThreatLauncherMarkers(this.savedMarks[1]);
      e.cinematicIntercept = S.cine;
      e.setShowDots(S.dots);
      e.autoRotate = S.rotate;
      Object.assign(window.TAMIR_ARC_CONFIG, this.savedArc);
      if (e.interceptAudio) e.interceptAudio.onArrive = null;
      e.camera.fov = this.savedFov;
      e.camera.updateProjectionMatrix();
      if (!keepCamera) {
        e._lookOn = false;
        Object.assign(e.targetCam, S.cam);
        Object.assign(e.camState, S.state);
      }
      this.plan = this.launchers = this.systemIds = this.held = this.track = null;
    }
  }

  window.Power4Director = Power4Director;
  const wait = setInterval(() => {
    const e = window.pvoEngine;
    if (!e || !e.tileTexCache) return;
    clearInterval(wait);
    setTimeout(() => Power4Director.preload(e), 2500);
  }, 500);
})();
