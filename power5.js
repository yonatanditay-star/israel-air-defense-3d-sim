// «Power 5»: трейлер на 32 секунды. Залп РСЗО из Южного Ливана, ответ «Железного купола», перехваты над Крайот.
// Только оркестровка штатных систем: пуски, полёт, перехваты, дым и звук движка. Здесь места, времена и камера.
// Надстройка над режиссёром Power 4: оттуда берутся остановка с возвратом настроек и укладка карты.
(function () {
  'use strict';

  const CFG = {
    battery: { lat: 32.831, lon: 35.057 },
    launcher: { lat: 33.10, lon: 35.21 },
    aim: [32.8355, 35.0675], // район Крайот
    // [секунда пуска ракеты, секунда перехвата, высота встречи в км, сдвиг точки падения на восток и на север в км]
    // Пуск «Тамира» выбирает сама батарея
    salvo: [
      // две первые — отдельно, вблизи; остальные — пока камера отъезжает
      [1.0, 16.8, 2.95, 0, 0], [1.8, 17.8, 2.75, -0.9, 0.3], [3.0, 19.6, 3.1, 0.2, 0.5], [3.5, 18.7, 2.7, -0.4, -0.1],
      [4.0, 20.5, 3.05, -0.7, 0.1], [4.6, 21.3, 2.7, 0.2, -0.1], [5.1, 22.2, 3.0, -0.3, 0.5], [5.6, 22.8, 2.85, -0.7, -0.3]
    ],
    cuts: [6.2], // единственная склейка: от РСЗО к «Железному куполу»
    endSec: 32,
    // Камеры. Место — курс и расстояние от своей ПУ. keys — [секунда, курс от направления на ПУ, взгляд вверх,
    // высота над колёсами в м, угол обзора, курс от ПУ к камере, расстояние до ПУ в м, near]
    // near — где движок держит самую чёткую карту, в единицах сцены от камеры; tall — добавки для вертикального кадра: курс, взгляд вверх, угол обзора
    shots: [
      { from: 'launcher', tall: [-3, 4, 12],
        keys: [[0, 7, 7, 2.2, 36, 262, 52, 0.05], [2.2, 8, 10, 2.8, 38, 266, 58, 0.05], [6.2, 13, 20, 12, 52, 280, 190, 0.05]] },
      // Стоим у батареи, провожаем ракету взглядом, затем поднимаемся вслед за «Тамирами» и встаём на высоте перехватов
      // сбоку от них, в 1–2 км: попадания прямо перед глазами. Здесь второе число — сам курс взгляда (abs)
      { from: 'battery', abs: true, tall: [0, 0, 11],
        keys: [[6.2, 36, 13, 2.4, 46, 216, 32, 0.05], [8.4, 42, 18, 2.4, 46, 216, 105, 0.05], [12.6, 80, 14, 2.4, 46, 216, 105, 0.05],
          [14.6, 112, 11, 900, 54, 290, 1100, 0.5], [16.8, 80, 6, 2320, 52, 356, 2600, 0.7], [24, 79, 6, 2350, 48, 359, 2600, 0.7], [32, 81, 5, 2420, 52, 361, 2450, 0.7]] }
    ],
    // Камера провожает «Тамир»: n — какой по счёту пуск, in/out — секунды перевода взгляда на ракету и обратно, zoom — приближения
    // Камера стоит на месте: видны два первых пуска, затем взгляд вверх на второй «Тамир» и приближение к нему
    // Замедление первого перехвата — тот же кадр, что показывает симулятор: камера сбоку от точки встречи, ракеты входят с краёв.
    // brake..sep — расстояние между ракетами (в единицах сцены), на котором темп плавно падает; k и after — темп до и после подрыва
    // fov — угол обзора на подлёте и после подрыва; big — во сколько раз крупнее рисуются ракета и «Тамир» в этом кадре (иначе точки)
    slow: { sep: 0.026, brake: 0.045, flyIn: 0.9, flyOut: 0.8, k: 0.055, after: 0.5, holdSec: 0.9, dist: 0.056, pitch: -0.15, fov: [34, 60], lengthM: 6.5, burst: 0.0036, split: 0.0078 }, // lengthM — обе ракеты в этом кадре одной длины; burst — на каком расстоянии «Тамир» рвётся на осколки
    track: [],
    // Взгляд догоняет цель мягко, как рука оператора (1/с); выше maxUp градусов голову не задираем: ракета остаётся в верхней части кадра
    cloudClear: [1.6, 2.8], // облачка ближе 6–11 км растворяются: камера поднимается к перехватам и не входит в облако
    ease: { w: 2.6, maxUp: 60 },
    // Камера летит за первым «Тамиром»: t — секунды сцены от старта подлёта до его конца, dist — дистанция в конце, grow — насколько к концу укрупнены модели
    chase: { t: [7.8, 17.0], dist: 0.07, grow: 0.6, up: 18, rush: [10.2, 15.6], speed: 3.2 }, // up — выше этого угла (градусы) взгляд не задирается: камера сама поднимается за ракетой, земля остаётся в кадре
    // Перистые облака над сценой: n волокон на 12–16 км в радиусе до spreadU единиц сцены (1 = 4 км), вдоль ветра wind (рад)
    cirrus: { n: 90, spreadU: 26, wind: 0.55 },
    // Звук перехватов: до секунды пути — как есть, дальше чуть быстрее настоящего, чтобы хлопки уместились в ролик
    lag: { fromSec: 1, k: 0.75 },
    bangBoost: 1.3, // камера в 1–2 км от хлопков: обычный разгон записи (4,5) делал их громче пусков вплотную
    kick: { launch: 0.35, hit: 0.22, hz: 7, decay: 4 }, // камера вздрагивает от звука пуска и хлопка, градусы
    smokeRag: 0.22,
    // Дым залпа в этой сцене уходит назад и не прячет машину: её видно сбоку, пока идут пуски
    rocketTrail: { puffMaxM: 12, rag: 0.45 },
    rocketSmoke: {
      timers: { smokeLifeSec: [2.5, 4.5], dustLifeSec: [4, 7] },
      jet: { widthKm: [0.003, 0.006], alpha: 0.5 },
      roll: { count: 9, puffKm: [0.0035, 0.006], alpha: 0.45 },
      engulf: { count: 3, sec: [0.1, 0.25], alpha: 0.16, revealSec: [0.3, 0.6], boxFrac: 0.2, puffKm: [0.002, 0.0035] },
      column: { count: 0 },
      glow: { radiusKm: 0.0045, intensity: 0.65 }
    },
    extraFx: false, // свои «раскол», нити и огненная вспышка подрыва; false — перехват как в самом симуляторе
    flash: 0.38, // вспышка пуска рассчитана на вид с километров (50 м); рядом с ПУ такая закрывала полкадра
    ground: { launcher: [0x8a7a58, 0x6d6a45], battery: [0x9a8a66, 0x767049] }, // цвет сухой земли и травы у двух ПУ
    shake: 0.12
  };
  window.POWER5_CONFIG = CFG;

  const D2R = Math.PI / 180;
  const clamp01 = (x) => Math.min(1, Math.max(0, x));
  const smooth = (x) => { const k = clamp01(x); return k * k * (3 - 2 * k); };
  const smoother = (x) => { const k = clamp01(x); return k * k * k * (k * (6 * k - 15) + 10); };
  const THREADS = 56, SIDE = 14, SEG = 9, SPLIT = 3, SPARKS = 7; // нити подрыва (из них вбок), звеньев в нити; «раскол» перед подрывом: нити и искры
  const MOVE_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyC', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Equal', 'Minus', 'NumpadAdd', 'NumpadSubtract'];
  const lagMap = (s) => (s <= CFG.lag.fromSec ? s : CFG.lag.fromSec + (s - CFG.lag.fromSec) * CFG.lag.k);
  // точка в m метрах от ПУ по курсу brg
  const place = (from, brg, m) => {
    const o = CFG[from], km = m / 1000;
    return [o.lat + (Math.cos(brg * D2R) * km) / 111.2, o.lon + (Math.sin(brg * D2R) * km) / 93.4];
  };

  // Площадка вокруг ПУ. Движок ставит модели на 8 м выше карты, с земли это видно как «машина в воздухе»;
  // пологий холм с грунтом, камнями и кустами подходит под колёса и плавно сходит к карте
  const soil = () => {
    const n = 512, c = document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d');
    g.fillStyle = '#c8c8c8';
    g.fillRect(0, 0, n, n);
    const blot = (count, r0, r1, a) => {
      for (let i = 0; i < count; i++) {
        const x = Math.random() * n, y = Math.random() * n, r = r0 + Math.random() * (r1 - r0), v = Math.random() < 0.5 ? 60 : 250;
        g.fillStyle = `rgba(${v},${v},${v},${a * Math.random()})`;
        for (const dx of [-n, 0, n]) for (const dy of [-n, 0, n]) {
          if (x + dx + r < 0 || x + dx - r > n || y + dy + r < 0 || y + dy - r > n) continue;
          g.beginPath();
          g.ellipse(x + dx, y + dy, r, r * (0.5 + Math.random() * 0.5), i, 0, 7);
          g.fill();
        }
      }
    };
    blot(260, 12, 46, 0.1);
    blot(1500, 2, 8, 0.2);
    blot(6000, 0.5, 1.8, 0.45);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 16;
    return t;
  };
  const wave = (x, z) => Math.sin(x * 0.071 + z * 0.043) * 0.5 + Math.sin(x * 0.031 - z * 0.087 + 2) * 0.3 + Math.sin(x * 0.19 + z * 0.23 + 1) * 0.2;
  const MT = 0.00025; // метр в единицах сцены
  const LIFT = { launcher: 0.00002, battery: 0.00002 }; // на какой высоте над рельефом движок ставит модель
  class Site {
    constructor(e, name, tex) {
      this.e = e;
      this.name = name;
      this.group = new THREE.Group();
      const A = 96, R = 46, pos = [], uv = [], col = [], idx = [], [c1, c2] = CFG.ground[name].map((h) => new THREE.Color(h)), c = new THREE.Color();
      for (let i = 0; i <= R; i++) {
        const d = 420 * Math.pow(i / R, 2);
        for (let j = 0; j <= A; j++) {
          const a = (j / A) * Math.PI * 2, x = Math.cos(a) * d, z = Math.sin(a) * d;
          pos.push(x * MT, 0, z * MT);
          uv.push(x / 14, z / 14);
          c.copy(c1).lerp(c2, Math.min(1, Math.max(0, 0.5 + wave(x * 1.7, z * 1.7) * 0.9))).multiplyScalar(0.9 + 0.12 * wave(z * 3, x * 3));
          col.push(c.r, c.g, c.b, 1 - Math.min(1, Math.max(0, (d - 290) / 125)));
          if (i < R && j < A) { const q = i * (A + 1) + j; idx.push(q, q + 1, q + A + 1, q + 1, q + A + 2, q + A + 1); }
        }
      }
      const g = (this.geo = new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
      g.setIndex(idx);
      const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: tex, vertexColors: true, transparent: true }));
      m.renderOrder = 15;
      if (name === 'battery') m.material.depthFunc = THREE.AlwaysDepth; // бугры карты не пробиваются сквозь площадку; модель рисуется позже
      this.group.add(m);
      // мягкая тень под машиной
      const sc = document.createElement('canvas');
      sc.width = sc.height = 128;
      const sg = sc.getContext('2d'), gr = sg.createRadialGradient(64, 64, 8, 64, 64, 64);
      gr.addColorStop(0, 'rgba(0,0,0,.8)'); gr.addColorStop(0.5, 'rgba(0,0,0,.5)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      sg.fillStyle = gr;
      sg.fillRect(0, 0, 128, 128);
      const sh = name === 'launcher' ? [6, 13] : [9, 9];
      this.shade = new THREE.Mesh(new THREE.PlaneGeometry(sh[0] * MT, sh[1] * MT).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }));
      this.shade.renderOrder = 16;
      this.group.add(this.shade);
      // камни и низкие кусты
      const lump = (n) => { const q = new THREE.IcosahedronGeometry(1, n), p = q.attributes.position; for (let i = 0; i < p.count; i++) { const k = 1 + 0.28 * Math.sin(p.getX(i) * 7 + p.getY(i) * 5) * Math.cos(p.getZ(i) * 6); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k); } q.computeVertexNormals(); return q; };
      const O = new THREE.Object3D();
      this.props = [];
      for (const [n, geo, tint, r0, r1, flat] of [[900, lump(1), [0x5f7a2c, 0x8a8f45], 0.1, 0.5, 0.7], [260, lump(0), [0xc9bfa6, 0x9c927c], 0.05, 0.22, 0.6]]) {
        const im = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ emissive: 0x23280f }), n), a = new THREE.Color(tint[0]), b = new THREE.Color(tint[1]), list = [];
        for (let i = 0; i < n; i++) {
          const d = 13 + 170 * Math.pow(Math.random(), 1.4), an = Math.random() * 6.283, r = r0 + (r1 - r0) * Math.pow(Math.random(), 2);
          list.push([Math.cos(an) * d, Math.sin(an) * d, r, Math.random() * 6]);
          im.setColorAt(i, c.copy(a).lerp(b, Math.random()));
        }
        im.frustumCulled = false;
        im.userData = { list, flat, O };
        this.props.push(im);
        this.group.add(im);
      }
    }
    // при отъезде площадка растворяется: с высоты она выглядела бы пятном на карте
    fade(m) {
      const k = 1 - Math.min(1, Math.max(0, (m - 260) / 380));
      this.group.visible = k > 0;
      this.group.children[0].material.opacity = k;
      this.shade.material.opacity = k;
      for (const im of this.props) im.visible = m < 420;
    }
    // ставится под модель: y — низ колёс; clear — точки, где стоит камера
    place(p, y, turn, clear) {
      const e = this.e, P = this.geo.attributes.position, ridge = this.name === 'launcher' ? 11 : 0;
      // у РСЗО дальний край площадки поднят невысокой грядой: она закрывает смазанную под острым углом карту у горизонта
      const h0 = (x, z, d) => ridge * MT * Math.exp(-Math.pow((d - 175) / 62, 2)) * (0.85 + 0.3 * wave(x * 0.6, z * 0.6));
      const h = (x, z, d) => h0(x, z, d) + low(x, z, d);
      const low = (x, z, d) => {
        const k = Math.min(1, Math.max(0, (d - (ridge ? 190 : 210)) / 200)), q = k * k * (3 - 2 * k), flat = Math.min(1, Math.max(0, (d - 12) / 30));
        return q < 1e-4 ? wave(x, z) * 0.35 * flat * MT : (1 - q) * wave(x, z) * 0.35 * flat * MT + q * (e.getTerrainY(p.x + x * MT, p.z + z * MT) - y - 6 * MT);
      };
      this.group.visible = true;
      this.group.position.set(p.x, y, p.z);
      for (let i = 0; i < P.count; i++) { const x = P.getX(i) / MT, z = P.getZ(i) / MT; P.setY(i, h(x, z, Math.hypot(x, z))); }
      P.needsUpdate = true;
      this.geo.computeVertexNormals();
      this.geo.computeBoundingSphere();
      this.shade.rotation.y = turn;
      this.shade.position.y = 0.06 * MT;
      for (const im of this.props) {
        const { list, flat, O } = im.userData;
        list.forEach(([x, z, r, a], i) => {
          const near = clear.some((c) => Math.hypot(c[0] - x, c[1] - z) < 15);
          O.position.set(x * MT, h(x, z, Math.hypot(x, z)) + r * 0.25 * MT, z * MT);
          O.rotation.set(0, a, 0);
          O.scale.set(r, r * flat, r).multiplyScalar(near ? 1e-6 : MT);
          O.updateMatrix();
          im.setMatrixAt(i, O.matrix);
        });
        im.instanceMatrix.needsUpdate = true;
      }
      e.scene.add(this.group);
    }
  }

  class Power5Director extends window.Power4Director {
    start(opts = {}) {
      const e = this.e;
      this.autoCam = opts.autoCamera !== false;
      this.saved = {
        cam: { ...e.targetCam }, state: { ...e.camState }, rotate: e.autoRotate, cine: e.cinematicIntercept,
        layers: { ...e.visibleLayers }, selected: e.selectedSystemId, dots: e.showDots
      };
      this.savedView = [e.showLabels, e.showBorders, e.showDomes];
      this.savedArc = { ...window.TAMIR_ARC_CONFIG };
      this.savedRag = window.SOLID_PLUME_KINDS.tamir.rag;
      window.SOLID_PLUME_KINDS.tamir.rag = CFG.smokeRag;
      e.autoRotate = false;
      e.cancelPlacementMode();
      this.savedMarks = [e.showBatteryMarkers, e.showThreatLauncherMarkers];
      e.setShowBatteryMarkers(false);
      e.setShowThreatLauncherMarkers(false);
      e.setShowDots(false);
      e.setShowLabels(false);
      e.setShowBorders(false);
      e.setShowDomes(false);
      this.before = new Set(); // всё, что сцена добавит, потом освобождается
      e.scene.traverse((o) => { if (o.geometry) this.before.add(o.geometry); });
      this.savedFov = e.camera.fov;
      e.cinematicIntercept = false;
      e.unfollowThreat();
      Object.keys(e.visibleLayers).forEach((id) => { e.visibleLayers[id] = false; });
      this.systemIds = [e.addDefenseSystem('iron-dome', CFG.battery.lat, CFG.battery.lon).id];
      const l = e._createMlrsLauncherAt(CFG.launcher.lat, CFG.launcher.lon);
      l.targetLatLon = CFG.aim.slice();
      l.targetName = 'Крайот';
      this.launchers = [l];
      this._buildSites();
      this._buildCirrus();
      e._spawnLaunchFX = (...a) => { // только на время сцены, снимается в stop()
        e._spawnParticle = (p, v, c, s0, s1, ...q) => Object.getPrototypeOf(e)._spawnParticle.call(e, p, v, c, s0 * CFG.flash, s1 * CFG.flash, ...q);
        try { Object.getPrototypeOf(e)._spawnLaunchFX.apply(e, a); } finally { delete e._spawnParticle; }
      };
      e.flatPads = true; // карта под площадками опускается до ровного луга, снимается в stop()
      e._updateClouds3D = (dt, simDt) => { // только на время сцены, снимается в stop()
        Object.getPrototypeOf(e)._updateClouds3D.call(e, dt, simDt); // без simDt ветер становился NaN, и после ролика мир чернел
        const u = e.cloudMat && e.cloudMat.uniforms;
        if (!u) return;
        u.uClear.value = 1;
        u.uClearR.value.set(CFG.cloudClear[0], CFG.cloudClear[1]);
        u.uInCloud.value = 0;
      };
      const T = window.SOLID_PLUME_KINDS.rocket, V = window.LAUNCH_PLUME_VFX_CONFIG.profiles;
      this.savedSmoke = [{ ...T }, V.rocket];
      Object.assign(T, CFG.rocketTrail);
      V.rocket = { ...V.rocket };
      for (const k in CFG.rocketSmoke) V.rocket[k] = { ...V.rocket[k], ...CFG.rocketSmoke[k] };
      CFG.shots.forEach((S) => {
        const o = CFG[S.from], p = window.latLonToXZ(o.lat, o.lon), y = e.getTerrainY(p.x, p.z) + LIFT[S.from];
        const to = window.latLonToXZ(CFG.aim[0], CFG.aim[1]);
        const path = S.keys.map((k) => { const [a, b] = place(S.from, k[5], k[6]), q = window.latLonToXZ(a, b); return [(q.x - p.x) / MT, (q.z - p.z) / MT]; });
        this.sites[S.from].place(p, y, S.from === 'launcher' ? Math.atan2(to.x - p.x, to.z - p.z) : 0, path);
      });
      // тёмный круг под моделью висит на высоте колёс — здесь его заменяет тень на грунте
      for (const root of [l.root, e.batteryObjects[this.systemIds[0]]]) if (root) root.traverse((o) => { if (o.geometry && o.geometry.type === 'CircleGeometry' && o.renderOrder === 16) o.visible = false; });
      this.held = [];
      this.next = this.shot = 0;
      this.tamirs = [];
      this.real = 0;
      this.scaleNow = 1;
      this.close = null;
      this._build();
      this.kickA = this.kickT = this.camT = 0;

      if (e.plumeAudio) e.plumeAudio.clear();
      if (e.interceptAudio) {
        e.interceptAudio.clear();
        e.interceptAudio.onArrive = this._onBoom || (this._onBoom = () => this._kick(CFG.kick.hit));
      }
      window.INTERCEPT_AUDIO_CONFIG.lagMap = lagMap;
      const bang = window.INTERCEPT_AUDIO_CONFIG.samples['iron-dome'];
      this.savedBoost = bang.boost;
      bang.boost = CFG.bangBoost;
      this.active = true;
      this.waiting = false;
      this.t = 0;
      this._placeCamera(0, true);
      this._fillMap();
    }

    // Карта всех трёх мест грузится в кэш заранее, вскоре после открытия страницы
    static preload(e) {
      for (const S of CFG.shots) for (const k of S.keys.length > 4 ? [S.keys[0], S.keys[3], S.keys[S.keys.length - 1]] : [S.keys[0]]) {
        const [lat, lon] = place(S.from, k[5], k[6]);
        for (const [z, r] of e.touchUi ? [[12, 4], [14, 2], [16, 1]] : [[10, 4], [12, 6], [14, 3], [15, 2], [16, 2]]) e._preloadLocationTiles(lat, lon, [z], r);
      }
    }

    _buildSites() {
      if (this.sites) return;
      const tex = soil();
      this.sites = { launcher: new Site(this.e, 'launcher', tex), battery: new Site(this.e, 'battery', tex) };
    }

    // Темп сцены: движок умножает на него свой шаг времени
    slowScale() {
      return this.scaleNow;
    }

    // Замедленный перехват первой пары: камера без склейки подлетает к точке встречи, снимает подрыв сбоку и так же возвращается
    _closeUp() {
      const e = this.e, K = CFG.slow, ic = this.tamirs[0], th = ic && ic.threat;
      const live = !!(ic && ic.alive && th && th.alive && th.currentPos);
      let C = this.close;
      if (!C) {
        const sep = live ? ic.pos.distanceTo(th.currentPos) : Infinity;
        this.scaleNow = Math.pow(K.k, smooth((K.brake - sep) / (K.brake - K.sep)));
        if (sep <= K.sep && this.autoCam) { // один раз за сцену
          const M = this._M.addVectors(ic.pos, th.currentPos).multiplyScalar(0.5);
          if (ic.targetPos && ic.targetPos.distanceTo(M) < 0.1) M.copy(ic.targetPos);
          let yaw = Math.atan2(th.currentPos.x - ic.pos.x, th.currentPos.z - ic.pos.z) + Math.PI / 2;
          if (Math.sin(yaw) * (this._obs.x - M.x) + Math.cos(yaw) * (this._obs.z - M.z) < 0) yaw += Math.PI; // со стороны общей точки
          const o = this._o.copy(M);
          o.x += Math.sin(yaw) * K.dist; o.z += Math.cos(yaw) * K.dist; o.y += Math.sin(K.pitch) * K.dist;
          C = this.close = { M, o, from: this.real, hit: null, end: null, burst: null, u: 0, models: [th.mesh, ic.mesh].filter(Boolean).map((m) => {
            const B = this._chaseBase;
            if (B && B.m === m) return [m, B.s, B.k, CFG.chase.grow]; // «Тамир» уже укрупнён в подлёте
            return [m, m.scale.clone(), this._modelK(m), 0];
          }) };
          window.INTERCEPT_AUDIO_CONFIG.lagMap = this._lagNear; // камера в полутораста метрах: хлопок вместе со вспышкой
        }
      }
      if (!C) return;
      if (C.end === null) {
        if (C.hit === null && (!live || this.real - C.from > 7)) C.hit = this.real;
        this.scaleNow = C.hit === null ? K.k : K.k * Math.pow(K.after / K.k, smooth((this.real - C.hit) / 0.35));
        if (C.hit !== null && this.real - C.hit >= K.holdSec) C.end = this.real;
      } else this.scaleNow = Math.pow(K.after, 1 - smooth((this.real - C.end) / K.flyOut));
      // насколько камера уже в ближнем кадре: 0 — общий план, 1 — ближний
      C.u = C.end === null ? smoother((this.real - C.from) / K.flyIn) : 1 - smoother((this.real - C.end) / K.flyOut);
      for (let i = 0; i < C.models.length; i++) C.models[i][0].scale.copy(C.models[i][1]).multiplyScalar(Math.pow(C.models[i][2], C.end === null ? C.models[i][3] + (1 - C.models[i][3]) * C.u : C.u));
      if (CFG.extraFx && C.end === null && C.burst === null && live) {
        const sep = ic.pos.distanceTo(th.currentPos);
        if (sep <= K.burst) this._burst(C, ic.pos, th.currentPos);
        else if (sep <= K.split) this._split(ic.pos, th.currentPos);
      }
      this._stepSplit();
      if (live) this.burst.tgt.copy(th.currentPos);
      if (CFG.extraFx) this._boom(C);
      if (C.burst !== null && ic.mesh) { ic.mesh.visible = false; if (ic.flare) ic.flare.visible = false; }
      if (C.end !== null && C.u <= 0) window.INTERCEPT_AUDIO_CONFIG.lagMap = lagMap;
      this._stepBurst(C);
    }

    // во сколько раз растянуть модель, чтобы она стала длиной lengthM
    _modelK(m) {
      const q = m.quaternion.clone(), p = m.position.clone();
      m.quaternion.identity(); m.position.set(0, 0, 0); m.updateMatrixWorld(true);
      const s = new THREE.Box3().setFromObject(m).getSize(new THREE.Vector3());
      m.quaternion.copy(q); m.position.copy(p); m.updateMatrixWorld(true);
      return (CFG.slow.lengthM * MT) / Math.max(s.x, s.y, s.z, 1e-9);
    }

    // Всё, что понадобится по ходу сцены, создаётся заранее: в кадрах новых объектов нет
    _build() {
      const e = this.e;
      this._M = new THREE.Vector3(); this._o = new THREE.Vector3();
      this._tmp = [0, 1, 2, 3, 4].map(() => new THREE.Vector3());
      this._side = new THREE.Vector3(0, 0, 1); this._up = new THREE.Vector3(0, 1, 0);
      this._chaseBase = null;
      this._from = null;
      this._lagNear = (s) => s * 0.05;
      // затемнение на склейке
      const fade = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
        uniforms: { uK: { value: 0 } }, transparent: true, depthTest: false, depthWrite: false,
        vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: 'uniform float uK; void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, uK); }'
      }));
      fade.frustumCulled = false;
      fade.renderOrder = 1e4;
      this.fader = new THREE.Group(); // порядок группы старше порядка объектов: батарея не проступает сквозь затемнение
      this.fader.renderOrder = 1e4;
      this.fader.add(fade);
      this.fader.visible = false;
      // подрыв: тонкие дымные нити, редкие осколки, вспышка и лёгкий дымок
      const line = (n, shade) => {
        const g = new THREE.BufferGeometry(), col = new Float32Array(n * 6);
        for (let i = 0; i < n; i++) { const c = shade(i); col.set([...c, ...c], i * 6); }
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 6), 3));
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
        const m = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
        m.frustumCulled = false;
        m.renderOrder = 40;
        return m;
      };
      const disc = (stops) => {
        const c = document.createElement('canvas');
        c.width = c.height = 64;
        const g = c.getContext('2d'), grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
        for (const [at, color] of stops) grad.addColorStop(at, color);
        g.fillStyle = grad;
        g.fillRect(0, 0, 64, 64);
        return new THREE.CanvasTexture(c);
      };
      const blaze = () => { // рваная огненная вспышка: белое ядро, неровные языки и тонкие лучи
        const c = document.createElement('canvas');
        c.width = c.height = 256;
        const g = c.getContext('2d');
        let seed = 11;
        const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        const blob = (x, y, r, inner, outer) => {
          const grad = g.createRadialGradient(x, y, 0, x, y, r);
          grad.addColorStop(0, inner); grad.addColorStop(1, outer);
          g.fillStyle = grad;
          g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
        };
        for (let i = 0; i < 26; i++) { // языки пламени по краю
          const a = rnd() * Math.PI * 2, d = 14 + rnd() * 44;
          blob(128 + Math.cos(a) * d, 128 + Math.sin(a) * d, 8 + rnd() * 22, 'rgba(255,150,40,0.8)', 'rgba(200,70,10,0)');
        }
        g.lineCap = 'round';
        for (let i = 0; i < 22; i++) { // лучи раскалённых частиц
          const a = rnd() * Math.PI * 2, d = 50 + rnd() * 76;
          g.strokeStyle = 'rgba(255,205,120,0.9)';
          g.lineWidth = 0.8 + rnd() * 1.8;
          g.beginPath(); g.moveTo(128 + Math.cos(a) * 18, 128 + Math.sin(a) * 18); g.lineTo(128 + Math.cos(a) * d, 128 + Math.sin(a) * d); g.stroke();
        }
        for (let i = 0; i < 12; i++) blob(128 + (rnd() - 0.5) * 34, 128 + (rnd() - 0.5) * 34, 10 + rnd() * 16, 'rgba(255,255,235,1)', 'rgba(255,200,80,0)');
        return new THREE.CanvasTexture(c);
      };
      const sprite = (map, color, order, blending) => {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, color, transparent: true, depthWrite: false, blending }));
        s.renderOrder = order;
        return s;
      };
      const B = this.burst = {
        threads: line(THREADS * SEG, (i) => (Math.floor(i / SEG) % 3 ? [0.52, 0.5, 0.47] : [0.93, 0.91, 0.87])),
        split: line(SPLIT * SEG, () => [0.5, 0.48, 0.45]),
        sparks: line(SPARKS, () => [1, 0.78, 0.45]),
        flashMap: blaze(),
        puffMap: disc([[0, 'rgba(255,255,255,0.9)'], [0.6, 'rgba(255,255,255,0.4)'], [1, 'rgba(255,255,255,0)']]),
        at: new THREE.Vector3(), tgt: new THREE.Vector3(), t: 0, on: false, dir: [], side: [], up: [], nose: new THREE.Vector3(), axis: new THREE.Vector3(), splitT: null, live: null, split3: [], spark: []
      };
      B.flash = sprite(B.flashMap, 0xffffff, 41, THREE.NormalBlending);
      B.boom = sprite(B.flashMap, 0xffffff, 42, THREE.NormalBlending); // взрыв самой ракеты
      B.puffs = [0, 1, 2, 3, 4].map((i) => ({ s: sprite(B.puffMap, i % 2 ? 0x77736e : 0x9e9a94, 39, THREE.NormalBlending), d: new THREE.Vector3(), size: 0 }));
      for (let i = 0; i < THREADS; i++) { B.dir.push(new THREE.Vector3()); B.side.push(new THREE.Vector3()); B.up.push(new THREE.Vector3()); }
      for (let i = 0; i < SPLIT; i++) B.split3.push(new THREE.Vector3());
      for (let i = 0; i < SPARKS; i++) B.spark.push(new THREE.Vector3());
      B.gas = sprite(B.puffMap, 0xcfcac2, 39, THREE.NormalBlending);
      B.reach = new Float32Array(THREADS); B.phase = new Float32Array(THREADS);
      B.hit = [B.threads, B.flash, ...B.puffs.map((p) => p.s)];
      B.pre = [B.split, B.sparks, B.gas];
      B.all = [...B.hit, ...B.pre, B.boom];
      for (const o of B.all) { o.visible = false; e.scene.add(o); }
      e.scene.add(this.fader);
      // сухой треск подрыва
      const A = e.audioCtx;
      this.crackBuf = null;
      if (A) {
        const n = Math.floor(A.sampleRate * 0.45), buf = A.createBuffer(1, n, A.sampleRate), d = buf.getChannelData(0);
        for (let i = 0; i < n; i++) { const t = i / A.sampleRate; d[i] = (Math.random() * 2 - 1) * Math.min(1, t / 0.002) * Math.exp(-t / 0.07); }
        this.crackBuf = buf;
      }
    }

    _dispose() {
      const e = this.e, B = this.burst;
      if (this.fader) {
        e.scene.remove(this.fader);
        this.fader.children[0].geometry.dispose();
        this.fader.children[0].material.dispose();
        this.fader = null;
      }
      if (!B) return;
      for (const o of B.all) { e.scene.remove(o); if (!o.isSprite) o.geometry.dispose(); o.material.dispose(); }
      B.flashMap.dispose();
      B.puffMap.dispose();
      this.burst = this.crackBuf = null;
    }

    // Подрыв боевой части «Тамира» рядом с целью: короткая вспышка, расходящиеся дымные нити и несколько мелких осколков
    _burst(C, at, to) {
      const B = this.burst, axis = this._tmp[0].subVectors(to, at).normalize(), v = this._tmp[1];
      const rand = (o) => o.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      for (let i = 0; i < THREADS; i++) { // первые — «разлом» вбок от пути цели, дальше веер в основном в её сторону
        if (i < SIDE) B.dir[i].crossVectors(axis, rand(v)).normalize().addScaledVector(axis, 0.25).normalize();
        else rand(B.dir[i]).multiplyScalar(i < THREADS * 0.65 ? 0.7 : 1.8).add(axis).normalize();
        B.side[i].crossVectors(B.dir[i], rand(v)).normalize();
        B.up[i].crossVectors(B.dir[i], B.side[i]);
        B.reach[i] = (i < SIDE ? 14 + Math.random() * 8 : 4 + Math.random() * 7) * MT;
        B.phase[i] = Math.random() * 6.3;
      }
      for (const p of B.puffs) { rand(p.d).multiplyScalar(2.2 * MT); p.size = (1.6 + Math.random() * 1.4) * MT; p.s.position.copy(at); }
      B.at.copy(at);
      B.flash.position.copy(at);
      B.t = this.real;
      B.on = true;
      C.burst = this.real;
      for (const o of B.hit) o.visible = true;
      this._crack();
    }

    _stepBurst(C) {
      const B = this.burst;
      if (!B || !B.on) return;
      const age = this.real - B.t;
      if (age > 1.1) { B.on = false; for (const o of B.all) o.visible = false; return; }
      const P = B.threads.geometry.attributes.position, grow = 1 - Math.exp(-age * 6), v = this._tmp[2], w = this._tmp[3];
      for (let i = 0, n = 0; i < THREADS; i++) {
        for (let j = 0; j <= SEG; j++) {
          const s = j / SEG, r = B.reach[i] * grow * (0.15 + 0.85 * s);
          const amp = B.reach[i] * 0.035 * s * (0.3 + age), a = s * 7 + B.phase[i] + age * 4;
          w.copy(B.at).addScaledVector(B.dir[i], r).addScaledVector(B.side[i], Math.sin(a) * amp).addScaledVector(B.up[i], Math.cos(a * 1.3) * amp);
          if (j) { P.setXYZ(n++, v.x, v.y, v.z); P.setXYZ(n++, w.x, w.y, w.z); }
          v.copy(w);
        }
      }
      P.needsUpdate = true;
      B.threads.material.opacity = 0.95 * clamp01(1 - age / 1.1);
      this._flame(B.flash, age, 9, 0.4);
      for (const p of B.puffs) {
        p.s.position.copy(B.at).addScaledVector(p.d, grow);
        p.s.scale.setScalar(p.size * (0.4 + grow));
        p.s.material.opacity = 0.75 * clamp01(age / 0.04) * clamp01(1 - age / 0.9);
      }
    }

    // «Раскол» перед подрывом: газ и искры у носа «Тамира», три тонкие нити расходятся назад
    _split(at, to) {
      const B = this.burst;
      if (B.splitT !== null) return;
      const axis = B.axis.subVectors(to, at).normalize(), v = this._tmp[1], w = this._tmp[4];
      const rand = (o) => o.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      v.crossVectors(axis, rand(w)).normalize();
      w.crossVectors(axis, v);
      for (let i = 0; i < SPLIT; i++) { const a = (i / SPLIT) * Math.PI * 2; B.split3[i].copy(v).multiplyScalar(Math.cos(a)).addScaledVector(w, Math.sin(a)); }
      for (let i = 0; i < SPARKS; i++) rand(B.spark[i]).multiplyScalar(0.8).add(axis).normalize();
      B.splitT = this.real;
      B.live = at; // живая позиция «Тамира»: эффект летит вместе с ним
      for (const o of B.pre) o.visible = true;
    }

    _stepSplit() {
      const B = this.burst;
      if (!B || B.splitT === null || !B.pre[0].visible) return;
      const age = this.real - B.splitT;
      const k = B.on ? clamp01(1 - (this.real - B.t) / 0.25) : clamp01(1 - (age - 0.6) / 0.3); // после подрыва гаснет
      if (k <= 0) { for (const o of B.pre) o.visible = false; return; }
      const nose = B.on ? B.nose : B.nose.copy(B.live).addScaledVector(B.axis, 3.2 * MT);
      const open = smooth(age / 0.25), v = this._tmp[2], w = this._tmp[3];
      const P = B.split.geometry.attributes.position;
      for (let i = 0, n = 0; i < SPLIT; i++) for (let j = 0; j <= SEG; j++) {
        const s = j / SEG;
        w.copy(nose).addScaledVector(B.axis, -7 * MT * s).addScaledVector(B.split3[i], (0.25 + 2.6 * s * s) * MT * open + Math.sin(s * 9 + i * 2 + age * 25) * 0.12 * s * MT);
        if (j) { P.setXYZ(n++, v.x, v.y, v.z); P.setXYZ(n++, w.x, w.y, w.z); }
        v.copy(w);
      }
      P.needsUpdate = true;
      const S = B.sparks.geometry.attributes.position;
      for (let i = 0; i < SPARKS; i++) {
        const r = (0.3 + ((age * 9 + i * 0.37) % 1) * 2.2) * MT;
        v.copy(nose).addScaledVector(B.spark[i], r); S.setXYZ(i * 2, v.x, v.y, v.z);
        v.addScaledVector(B.spark[i], 0.6 * MT); S.setXYZ(i * 2 + 1, v.x, v.y, v.z);
      }
      S.needsUpdate = true;
      B.split.material.opacity = 0.75 * k * open;
      B.sparks.material.opacity = k * clamp01(1 - age / 0.4);
      B.gas.position.copy(nose);
      B.gas.scale.setScalar((0.8 + 1.8 * open) * MT);
      B.gas.material.opacity = 0.5 * k * open;
    }

    // Три-четыре кадра: добела раскалённое пламя растёт, желтеет, краснеет и гаснет
    _flame(sp, age, m, turn) {
      const x = age / 0.055, mat = sp.material;
      mat.opacity = x < 1 ? (x < 0.3 ? 1 : 1 - (x - 0.3) / 0.7) : 0;
      mat.color.setRGB(1, 1 - 0.3 * clamp01(x), 1 - 0.55 * clamp01(x));
      mat.rotation = turn + x * 0.25;
      sp.scale.setScalar(m * MT * (0.65 + 0.55 * clamp01(x * 1.6)));
    }

    _boom(C) {
      const B = this.burst;
      if (C.hit === null) return;
      const age = this.real - C.hit;
      B.boom.visible = age < 0.055;
      if (!B.boom.visible) return;
      B.boom.position.copy(B.tgt);
      this._flame(B.boom, age, 15, 2.1);
    }

    _crack() {
      const e = this.e, A = e.audioCtx;
      if (!e.soundEnabled || !A || !this.crackBuf) return;
      const src = A.createBufferSource(), f = A.createBiquadFilter(), g = A.createGain();
      src.buffer = this.crackBuf;
      f.type = 'lowpass';
      f.frequency.value = 2600;
      g.gain.value = 0.55;
      src.connect(f); f.connect(g); g.connect(A.destination);
      src.start();
    }

    _kick(a) {
      const K = CFG.kick;
      this.kickA = Math.min(K.launch * 1.4, this.kickA * Math.exp(-this.kickT * K.decay) + a);
      this.kickT = 0;
    }

    update(simDt) {
      const e = this.e, T0 = this.t;
      this.t += simDt;
      this.kickT += simDt;
      this.real += simDt / this.scaleNow; // секунды на экране: по ним идут наплывы и замедление
      while (this.next < CFG.salvo.length && CFG.salvo[this.next][0] <= this.t) {
        const S = CFG.salvo[this.next++], first = e.threats.length;
        e.launchThreat('rocket', 0, false, null, this.launchers[0]);
        for (let i = first; i < e.threats.length; i++) {
          const th = e.threats[i];
          th.lastBmcCheckSim = Infinity; // до склейки батарея цель не берёт
          th.sectorSystemId = this.systemIds[0];
          th.interceptAltKm = S[2];
          th.hitAt = S[1];
          // место падения точно по плану вместо случайного разброса (~2 км): перехваты всегда ложатся в кадр
          const p = window.latLonToXZ(CFG.aim[0] + S[4] / 111.2, CFG.aim[1] + S[3] / 93.4);
          th.target.x = p.x; th.target.z = p.z; th.target.y = e.getTerrainY(p.x, p.z);
          this.held.push(th);
        }
        this._kick(CFG.kick.launch);
      }
      const cut = this.shot < CFG.cuts.length && T0 < CFG.cuts[this.shot] && this.t >= CFG.cuts[this.shot];
      if (cut) this.shot++;
      this._fadeFrame();
      if (cut && this.shot === 1) this._skipFlight();
      if (this.shot === 1) {
        for (const ic of e.interceptors) if (!ic.p5) { ic.p5 = true; this.tamirs.push(ic); this._kick(CFG.kick.launch * 0.8); }
      }
      if (this.t >= CFG.endSec) {
        e.stopPower4(true);
        return;
      }
      if (this.shot === 1) this._closeUp();
      // камера идёт за «Тамиром» — его мотор слышен сразу и в полную силу
      this.followed = this.shot === 1 && this.t > CFG.chase.t[0] && !(this.close && this.close.end !== null) ? this.tamirs[0] : null;
      // долгий участок слежения за «Тамиром» идёт быстрее (только темп показа): подъём и подход к встрече — в обычном
      if (this.shot === 1 && !this.close) {
        const R = CFG.chase.rush;
        this.scaleNow *= 1 + (CFG.chase.speed - 1) * smooth((this.t - R[0]) / 0.8) * (1 - smooth((this.t - R[1] + 0.8) / 0.8));
      }
      if (this.autoCam) this._placeCamera(this.t, cut);
      if (cut && this.autoCam) this._fillMap();
    }

    // Склейка пропускает около 40 секунд полёта: каждая ракета сдвигается вперёд по своей же траектории
    // так, чтобы пройти высоту встречи в назначенный момент. Скорость и форма траектории не меняются
    _skipFlight() {
      const e = this.e;
      for (const th of this.held) {
        if (!th.alive) continue;
        let lo = 0.5, hi = 1; // нисходящая ветвь
        for (let i = 0; i < 24; i++) {
          const m = (lo + hi) / 2;
          if (e._threatPosAt(th, m).y > th.interceptAltKm * window.KM_TO_UNITS) lo = m; else hi = m;
        }
        const t = Math.max(th.t, lo - (th.hitAt - this.t) / th.durationSec);
        th.elapsedSim = Math.max(th.elapsedSim, th.boostSec) + (t - th.t) * th.durationSec;
        th.t = t;
        th.currentPos = e._threatPosAt(th, t);
        th.pts = [th.currentPos.clone()];
        th.noSmoke = true; // двигатель давно погас
        th.lastBmcCheckSim = -1;
      }
      e.solidPlume.clear(); // дым пусковой остался в 30 км за кадром
      if (e.plumeAudio) e.plumeAudio.clear(); // рёв залпа обрывается вместе с кадром
    }

    // Свой ярус перистых на время сцены: рисунок и материал движка, расклад один и тот же при каждом запуске
    _buildCirrus() {
      const e = this.e, K = CFG.cirrus;
      if (!e.cloudMat || !e.cloudsGroup || !e.showClouds) return; // облака выключены — перистых тоже нет
      let seed = 7;
      const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const o = window.latLonToXZ(CFG.battery.lat, CFG.battery.lon), list = [];
      for (let i = 0; i < K.n; i++) { // спираль с разбросом: волокна покрывают небо без дыр и куч
        const r = K.spreadU * Math.sqrt((i + rnd()) / K.n), a = i * 2.39996 + rnd() * 0.6, w = 7 + rnd() * 9;
        list.push([Math.cos(a) * r, 3.0 + rnd(), Math.sin(a) * r, w, w * (0.34 + 0.26 * rnd()), 0.22 + 0.24 * rnd(), 12 + Math.floor(rnd() * 4) + rnd() * 0.99, K.wind + (rnd() - 0.5) * 0.22]);
      }
      list.sort((p, q) => Math.hypot(q[0], q[2]) - Math.hypot(p[0], p[2])); // дальние рисуются раньше
      const A = new Float32Array(K.n * 4), B = new Float32Array(K.n * 4);
      list.forEach((c, i) => { A.set(c.slice(0, 4), i * 4); B.set(c.slice(4), i * 4); });
      const geo = new THREE.InstancedBufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
      geo.setIndex([0, 1, 2, 0, 2, 3]);
      geo.setAttribute('aA', new THREE.InstancedBufferAttribute(A, 4));
      geo.setAttribute('aB', new THREE.InstancedBufferAttribute(B, 4));
      geo.instanceCount = K.n;
      this.cirrus = new THREE.Mesh(geo, e.cloudMat);
      this.cirrus.position.set(o.x, 0, o.z);
      this.cirrus.frustumCulled = false;
      this.cirrus.renderOrder = 13.9; // выше и дальше кучевых: рисуются до них
      e.scene.add(this.cirrus);
    }

    // Единственная склейка (РСЗО → «Купол»): короткий уход в чёрное и выход из него, без двойного изображения
    _fadeFrame() {
      const f = this.fader;
      if (!f) return;
      const at = CFG.cuts[0], t = this.t;
      const k = smooth(t < at ? (t - (at - 0.45)) / 0.4 : 1 - (t - at - 0.08) / 0.55);
      f.visible = k > 0;
      f.children[0].material.uniforms.uK.value = k;
    }

    // Положение камеры в момент t: плавная кривая через ключи (касательные общие, остановок в ключах нет)
    _key(K, t, c) {
      const n = K.length;
      let i = 0;
      while (i < n - 2 && t >= K[i + 1][0]) i++;
      const a = K[i], b = K[i + 1], h = b[0] - a[0], u = Math.min(1, Math.max(0, (t - a[0]) / h));
      // среднее гармоническое соседних скоростей: плавно и без перелёта за ключ
      const v = (j) => (K[j + 1][c] - K[j][c]) / (K[j + 1][0] - K[j][0]);
      const slope = (j) => (j <= 0 || j >= n - 1 || v(j - 1) * v(j) <= 0 ? 0 : (2 * v(j - 1) * v(j)) / (v(j - 1) + v(j)));
      const u2 = u * u, u3 = u2 * u;
      return (2 * u3 - 3 * u2 + 1) * a[c] + (u3 - 2 * u2 + u) * h * slope(i) + (3 * u2 - 2 * u3) * b[c] + (u3 - u2) * h * slope(i + 1);
    }

    _placeCamera(t, cut) {
      const e = this.e, tc = e.targetCam, w = this.wrote;
      // пользователь сам повернул или сдвинул камеру — автокамера отключается, сцена идёт дальше
      if (t > 0 && this.tcRef) {
        const dy = Math.atan2(Math.sin(tc.yaw - w.yaw), Math.cos(tc.yaw - w.yaw));
        if (tc !== this.tcRef || !e._lookOn || MOVE_KEYS.some((k) => e.keys.has(k)) || Math.abs(dy) > 0.0025 || Math.abs(tc.pitch - w.pitch) > 0.0025) { // приближение колесом или щипком само снимает _lookOn
          this.autoCam = false;
          return;
        }
      }
      const S = CFG.shots[this.shot], K = S.keys, tall = e.camera.aspect < 1 ? S.tall : null;
      const o = CFG[S.from], brg = this._key(K, t, 5), m = Math.exp(this._key(S.logM || (S.logM = K.map((k) => [k[0], Math.log(k[6])])), t, 1)); // отъезд ровный на глаз
      const [lat, lon] = place(S.from, brg, m), p = window.latLonToXZ(lat, lon);
      this._obs.set(p.x, 0, p.z);
      if (cut) { const b = window.latLonToXZ(o.lat, o.lon); this.ground = e.getTerrainY(b.x, b.z) + LIFT[S.from]; } // высота считается от колёс ПУ
      const toward = brg + 180, near = this._key(K, t, 7);
      this.sites[S.from].fade(m);
      this._obs.y = this.ground + (this._key(K, t, 3) / 1000) * window.KM_TO_UNITS;
      const A = e.dragMode ? 0 : CFG.shake, J = CFG.kick;
      const kick = this.kickA * Math.exp(-this.kickT * J.decay), ph = this.kickT * J.hz * Math.PI * 2;
      let fov = this._key(K, t, 4) + (tall ? tall[2] : 0);
      let head = (S.abs ? 0 : toward) + this._key(K, t, 1) + (tall ? tall[0] : 0), pitch = this._key(K, t, 2) + (tall ? tall[1] : 0);
      const G = this.gaze || (this.gaze = [0, 0, 0, 0, 0, 0]), dt = t - this.camT, W = CFG.ease.w;
      [head, pitch, fov].forEach((x, i) => { // критически затухающая пружина, точное решение: не зависит от частоты кадров
        if (cut || dt <= 0 || dt > 0.5) { G[i] = x; G[i + 3] = 0; return; }
        const y = G[i] - x, q = (G[i + 3] + W * y) * dt, k = Math.exp(-W * dt);
        G[i] = x + (y + q) * k;
        G[i + 3] = (G[i + 3] - W * q) * k;
      });
      this.camT = t;
      [head, pitch, fov] = G;
      // взгляд переходит на летящую ракету и обратно (после пружины, чтобы крупный план не отставал); она держится чуть выше середины кадра, под ней виден след
      if (this.shot === 1) for (const F of CFG.track) {
        const ic = this.tamirs[F.n], ease = (a) => { const k = Math.min(1, Math.max(0, (t - a[0]) / (a[1] - a[0]))); return k * k * k * (k * (6 * k - 15) + 10); };
        const w = ease(F.in) * (1 - ease(F.out));
        const wz = F.zoom ? ease(F.zoom) * (1 - ease(F.zoomOut || F.out)) : w;
        if (!ic || w <= 0) continue;
        const q = ic.mesh.position, dx = q.x - this._obs.x, dy = q.y - this._obs.y, dz = q.z - this._obs.z;
        const f = F.fov, flat = Math.hypot(dx, dz), h = Math.atan2(dx, -dz) / D2R, d = ((h - head + 540) % 360) - 180;
        const up = Math.atan2(dy, flat) / D2R;
        if (F.close) { // цель почти на уровне камеры: смотрим точно на неё
          head += d * w;
          pitch += (up - f * 0.08 - pitch) * w;
        } else { // пуск над головой: взгляд провожает мягко, не задираясь до зенита
          const M = CFG.ease.maxUp;
          head += Math.max(-30, Math.min(30, d * Math.cos(up * D2R))) * w;
          pitch += (M * Math.tanh((up - f * 0.1) / M) - pitch) * w;
        }
        fov *= Math.pow(f / fov, wz); // приближение ровное на глаз
      }
      const zoom = Math.min(1, fov / 50); // при приближении дрожь на экране та же
      head += (A * (Math.sin(t * 2.1) * 0.7 + Math.sin(t * 5.3 + 1) * 0.3) + kick * 0.5 * Math.sin(ph * 0.83)) * zoom;
      pitch += (A * (Math.sin(t * 2.7 + 2) * 0.6 + Math.sin(t * 6.9) * 0.4) + kick * Math.sin(ph)) * zoom;
      const C = this.close;
      let dist = near;
      // подлёт: камера физически идёт за «Тамиром» и всё время держит его в кадре, вниз взгляд не уходит
      const ic0 = this.tamirs[0], H = CFG.chase, s = smoother((t - H.t[0]) / (H.t[1] - H.t[0]));
      if (this.shot === 1 && ic0 && t > H.t[0] && (!C || C.end === null)) {
        const O = this._obs, T = this._tmp, goal = ic0.pos;
        if (!this._from) { // откуда камера тронулась и с какой стороны от ракеты она стояла
          this._from = O.clone();
          this._dir0 = O.clone().sub(goal);
          this._d0 = this._dir0.length();
          this._dir0.normalize();
          const v = ic0.velDir || this._up;
          this._side.set(v.z, 0, -v.x).normalize();
          if (this._side.x * this._dir0.x + this._side.z * this._dir0.z < 0) this._side.negate();
          this._side.y = Math.sin(CFG.slow.pitch);
          this._side.normalize();
        }
        const look = T[2].set(Math.sin(head * D2R) * Math.cos(pitch * D2R), Math.sin(pitch * D2R), -Math.cos(head * D2R) * Math.cos(pitch * D2R));
        const q = smoother((t - H.t[0]) / 0.7); // взгляд находит «Тамира» сразу, чтобы он не ушёл из кадра
        const a = smoother((t - H.t[0]) / 1.2), r = this._d0 * Math.pow(H.dist / this._d0, s);
        const chase = T[0].copy(this._dir0).lerp(this._side, s).normalize().multiplyScalar(r).add(goal);
        O.copy(this._from).lerp(chase, smoother((t - H.t[0]) / 4.5));
        const flat = Math.hypot(goal.x - O.x, goal.z - O.z);
        O.y += Math.max(0, goal.y - flat * Math.tan(H.up * D2R) - O.y) * a; // камера идёт вверх вместе с ракетой
        const to = T[3].subVectors(goal, O), far = to.length();
        const d = look.lerp(to.divideScalar(far), q).normalize().multiplyScalar(far);
        fov *= Math.pow(CFG.slow.fov[0] / fov, s);
        head = Math.atan2(d.x, -d.z) / D2R;
        pitch = Math.min(H.up + 14 * (1 - a), Math.atan2(d.y, Math.hypot(d.x, d.z)) / D2R - fov * 0.12 * q * (1 - s)); // горизонт всегда в кадре: в пустое небо камера не задирается // ракета чуть выше середины, под ней виден след и земля
        dist = Math.max(CFG.slow.dist, Math.min(near, d.length()));
        if (!C && ic0.mesh) { // модели укрупняются по мере подлёта, чтобы не быть точкой
          const m = ic0.mesh;
          if (!this._chaseBase) this._chaseBase = { m, s: m.scale.clone(), k: this._modelK(m) };
          m.scale.copy(this._chaseBase.s).multiplyScalar(Math.pow(this._chaseBase.k, H.grow * s));
        }
      }
      if (C && C.u > 0) {
        const u = C.u, O = this._obs, T = this._tmp, wide = T[0].subVectors(O, C.M), tight = T[1].subVectors(C.o, C.M), far = wide.length();
        const look = T[2].set(Math.sin(head * D2R) * Math.cos(pitch * D2R), Math.sin(pitch * D2R), -Math.cos(head * D2R) * Math.cos(pitch * D2R));
        const aim = T[3].copy(O).addScaledVector(look, far).lerp(C.M, Math.min(1, u * 1.5)); // взгляд сначала находит точку встречи, потом камера доезжает
        const r = far * Math.pow(tight.length() / far, u);
        O.copy(wide.normalize().lerp(tight.normalize(), u).normalize()).multiplyScalar(r).add(C.M);
        const d = aim.sub(O);
        head = Math.atan2(d.x, -d.z) / D2R;
        pitch = Math.atan2(d.y, Math.hypot(d.x, d.z)) / D2R;
        const F = CFG.slow.fov, h = C.hit === null ? 0 : Math.min(1, (this.real - C.hit) / 0.9), close = F[0] * Math.pow(F[1] / F[0], h * h * (3 - 2 * h)); // после подрыва отъезд, чтобы облако вошло в кадр
        fov *= Math.pow(close / fov, u);
        dist = Math.max(CFG.slow.dist, Math.min(near, d.length()));
      }
      this._aim(head, pitch, fov, dist, cut);
    }

    // Направить камеру из this._obs: курс и взгляд вверх в градусах
    _aim(head, pitch, fov, near, now) {
      const e = this.e, tc = e.targetCam, w = this.wrote;
      if (Math.abs(e.camera.fov - fov) > 0.001) {
        e.camera.fov = fov;
        e.camera.updateProjectionMatrix();
      }
      let yaw = Math.atan2(-Math.sin(head * D2R), Math.cos(head * D2R));
      yaw += Math.round((e.camState.yaw - yaw) / (Math.PI * 2)) * Math.PI * 2;
      e._lookP.copy(this._obs);
      e._lookOn = true;
      e._lookTC = this.tcRef = tc;
      tc.yaw = e.camState.yaw = yaw;
      tc.pitch = e.camState.pitch = -pitch * D2R;
      tc.distance = e.camState.distance = near;
      e._applyLookAnchor(tc);
      e._applyLookAnchor(e.camState);
      w.yaw = tc.yaw; w.pitch = tc.pitch; w.distance = tc.distance;
      if (now) {
        e.camera.position.copy(this._obs);
        e.camera.lookAt(tc.targetX, tc.targetY, tc.targetZ);
        e.camera.updateMatrixWorld();
      }
    }

    stop(keepCamera = false) {
      if (!this.active) return;
      const e = this.e;
      this._dispose();
      for (const k in this.sites) e.scene.remove(this.sites[k].group);
      if (this.cirrus) { e.scene.remove(this.cirrus); this.cirrus.geometry.dispose(); this.cirrus = null; }
      Object.assign(window.SOLID_PLUME_KINDS.rocket, this.savedSmoke[0]);
      window.LAUNCH_PLUME_VFX_CONFIG.profiles.rocket = this.savedSmoke[1];
      delete e._spawnLaunchFX;
      delete e._updateClouds3D;
      delete e.flatPads;
      if (e.cloudMat) e.cloudMat.uniforms.uClear.value = 0;
      const fov = e.camera.fov;
      super.stop(keepCamera);
      if (keepCamera) this._easeFov(fov, e.camera.fov);
      this.held = this.tcRef = null;
      window.INTERCEPT_AUDIO_CONFIG.lagMap = null;
      window.INTERCEPT_AUDIO_CONFIG.samples['iron-dome'].boost = this.savedBoost;
      e.setShowLabels(this.savedView[0]);
      e.setShowBorders(this.savedView[1]);
      e.setShowDomes(this.savedView[2]);
      // место режиссёра в движке возвращается Power 4 (движок прочтёт у него темп, выбранный до сцены)
      e.power4 = this.prev;
      e.power4.savedTimeScale = this.savedTimeScale;
    }

    // После сцены угол обзора возвращается к обычному плавно, без скачка
    _easeFov(from, to) {
      const e = this.e, t0 = performance.now(), f = () => {
        if (this.active || (e.power4 && e.power4.active)) return;
        const k = Math.min(1, (performance.now() - t0) / 1800);
        e.camera.fov = from + (to - from) * k * k * (3 - 2 * k);
        e.camera.updateProjectionMatrix();
        if (k < 1) requestAnimationFrame(f);
      };
      f();
    }
  }

  // Движок ведёт сцену через то же место, что и Power 4: обновление, сброс, Esc и кнопка работают без его правки
  const director = (e) => e.power5 || (e.power5 = new Power5Director(e));
  window.runPower5 = (opts) => {
    const e = window.pvoEngine;
    if (!e) return;
    if (e.soundEnabled) e._ensureRocketAudio();
    if (e.trailerRunning) e.stopTrailer(true);
    if (e.powerRunning) e.stopPower('power5');
    e.clearSimulation();
    const d = director(e);
    d.prev = e.power4 || new window.Power4Director(e);
    d.savedTimeScale = e.timeScale > 0 ? e.timeScale : 1;
    e.setTimeScale(1);
    if (e.callbacks.onTimeScaleAuto) e.callbacks.onTimeScaleAuto(1);
    e.power4 = d;
    d.start(opts || {});
    if (e.onPower4State) e.onPower4State(true, 5);
  };

  const wait = setInterval(() => {
    const e = window.pvoEngine;
    if (!e || !e.tileTexCache) return;
    clearInterval(wait);
    setTimeout(() => { Power5Director.preload(e); director(e)._buildSites(); }, 6000); // после карты Power 4
  }, 500);
})();
