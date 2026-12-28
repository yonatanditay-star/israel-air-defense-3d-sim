// Отработавшие ступени «Гадр», «Шахаб-3», «Хец-2» и «Хец-3»: полёт после отделения, торможение, нагрев, разрушение на обломки.
// Первую ступень «Шахаб-3» и «Гадр» в обычной игре дальше ведёт stage-fall.js: она падает до земли, и ПВО может её сбить.
// Остальное — чисто визуальный слой. Ракеты он только читает; в списки целей и перехватчиков ничего не добавляет,
// поэтому радары, наведение и вероятности перехвата о ступенях не знают.
(function () {
  const CFG = {
    maxBoosters: 24,
    maxFree: 96,             // ступени и створки перехватчиков: теперь ступени летят до самой земли, это минуты
    maxSmokes: 24, // ленты дымка от пустых ступеней перехватчиков
    wakeSec: 2.5,
    maxDebris: 96,
    maxParticles: 3000,
    maxStreaks: 40,          // сплошных огненных лент одновременно
    streakSec: 0.34,         // за сколько секунд полёта тянется лента
    stepSec: 0.1,            // наибольший подшаг физики
    kickBackMs: [2, 6],      // толчок назад вдоль оси, м/с
    kickSideMs: [0.2, 0.8],  // боковой толчок, м/с
    spinRad: [0.2, 0.6],     // кувыркание в пустоте, рад/с: оборот за 10–30 с
    spinMaxRad: 2.8,         // предел раскрутки набегающим воздухом
    rho0: 1.225,             // плотность воздуха у земли, кг/м³
    scaleHeightKm: 8.5,
    boosterBeta: 150,        // баллистический коэффициент ступени, кг/м² (мал: лёгкая пустая труба)
    debrisBeta: [35, 160],
    fluxFull: 3.0e7,         // ρ·v³, при котором свечение максимальное
    breakQ: 2600,            // скоростной напор разрушения, Па
    breakMaxAltKm: 65,
    breakMinAltKm: 45,       // ниже ступень целой не долетает
    debrisLife: [2.5, 5.5],  // с
    plumeFadeSec: 0.4
  };
  const rnd = (a, b) => a + Math.random() * (b - a);
  const clamp01 = (x) => Math.max(0, Math.min(1, x));

  // Части перехватчиков. z — середина части вдоль ракеты (вокруг неё она кувыркается), beta — кг/м²
  const PARTS = {
    // name — под этим именем ступень видна на карте, в списке, журнале и доступна камере; без имени (створки) не отслеживается.
    // loose — кг/м² у кувыркающейся пустой трубы: сразу после отделения она ещё летит носом вперёд (beta), затем тормозит сильнее.
    // burnSec — сколько секунд в сопле догорают остатки топлива (stage-fall.js).
    // Новая ступень или перехватчик подключается одной строкой здесь и вызовом stageInterceptor
    'a2-1': { z: -0.9, tail: -2.3, beta: 2600, loose: 480, smokeSec: 4.0, burnSec: 1.8, name: '1-я ступень «Хец-2»' },
    'st-1': { z: -1.25, tail: -2.1, beta: 1600, loose: 320, smokeSec: 3.5, name: 'Ускоритель «Станнера»' },
    'a3-1': { z: -1.1, tail: -2.2, beta: 2800, loose: 520, smokeSec: 4.5, burnSec: 2.2, name: '1-я ступень «Хец-3»' },
    // burns — только для роликов: в обычной игре вторая ступень раскаляется, но крупной частью долетает до земли
    'a3-2': { z: 0.6, tail: -0.3, beta: 180, burns: true, name: '2-я ступень «Хец-3»' },
    'a3-fl': { z: 1.8, beta: 30, burns: true, side: 1 },
    'a3-fr': { z: 1.8, beta: 30, burns: true, side: -1 }
  };

  // У каких перехватчиков разделение даёт вакуумное гало: 2-я ступень «Хец-3» и «Хец-2». 1-я ступень «Хец-3» (~28 км)
  // и «Станнер» — никогда, даже если на большом ускорении времени событие сработало чуть выше порога
  const HALO_PARTS = new Set(['a3-2', 'a2-1']);

  class SpentStageManager {
    constructor(engine) {
      this.e = engine;
      this.km = window.KM_TO_UNITS;
      this.boosters = [];
      this.debris = [];
      this.pool = {};
      this.noses = []; // боевые части, плавно сдвигаемые в центр узла ракеты
      this.clock = 0;
      this.lastDeath = 0;
      this.seq = 0;
      this._a = new THREE.Vector3();
      this._b = new THREE.Vector3();
      this._q = new THREE.Quaternion();
      this._m = new THREE.Matrix4();
      this._s = new THREE.Vector3();
      this._c = new THREE.Color();
      this.fall = new window.StageFall(this);
      this._buildDebris();
      this._buildParticles();
      this.streaks = [];
      this.smokes = [];
      this.streaksUsed = 0;
      this.sequences = []; // отделения перехватчиков, идущие прямо сейчас
      this._buildRings();
      this.warm = 3; // первые кадры рисуем пустые буферы: шейдеры собираются заранее, а не в миг отделения
    }

    // ---------- Воздух и нагрев ----------
    _rho(altKm) {
      return CFG.rho0 * Math.exp(-Math.max(0, altKm) / CFG.scaleHeightKm);
    }
    // Торможение: |Δv| за шаг не больше половины |v|, поэтому скорость не меняет знак при любом ускорении времени
    _drag(v, rho, beta, dt, out) {
      const ms = (v.length() / this.km) * 1000;
      return out.copy(v).multiplyScalar(-Math.min(0.5, (0.5 * rho * ms * dt) / beta));
    }
    _heat(rho, v) {
      const ms = (v.length() / this.km) * 1000;
      if (ms < 1550) return 0;
      const gate = clamp01((ms - 1550) / 1050);
      return Math.sqrt(clamp01((rho * ms * ms * ms) / CFG.fluxFull)) * gate * gate * (3 - 2 * gate);
    }
    // Тёмно-красный → ярко-оранжевый → бело-жёлтый
    _heatColor(h, out) {
      if (h < 0.5) {
        const k = h / 0.5;
        return out.setRGB(0.32 + 0.68 * k, 0.02 + 0.36 * k, 0.03 * k);
      }
      const k = (h - 0.5) / 0.5;
      return out.setRGB(1, 0.38 + 0.54 * k, 0.03 + 0.62 * k);
    }

    // ---------- Отделение ----------
    // Копия дуги ракеты: пока воздуха нет, ступень летит по ней же рядом с боевой частью
    _makePath(t) {
      return {
        origin: { x: t.origin.x, y: t.origin.y, z: t.origin.z },
        target: { x: t.target.x, y: t.target.y, z: t.target.z },
        peakY: t.peakY,
        modelType: t.modelType,
        isCruise: false,
        lateralArc: t.lateralArc,
        doglegFreq: t.doglegFreq,
        durationSec: t.durationSec,
        boostSec: t.boostSec,
        elapsedSim: t.elapsedSim,
        t: t.t
      };
    }
    _pathRate(p, pos) {
      const e = this.e;
      return (e._accelFactor(p.elapsedSim, p.boostSec) * e._ballisticSpeedMod(p, p.t, pos.y / this.km)) / p.durationSec;
    }
    _pathVel(p, pos, out) {
      const d = 0.0005;
      const t0 = Math.max(0, Math.min(1 - d, p.t - d * 0.5));
      return out
        .copy(this.e._threatPosAt(p, t0 + d))
        .sub(this.e._threatPosAt(p, t0))
        .multiplyScalar(this._pathRate(p, pos) / d);
    }

    _acquire(kind, src, plumeSrc) {
      // Ступени перехватчиков с обугливанием — только в обычной игре; для роликов отдельный запас прежних моделей
      const own = !!(PARTS[kind] && PARTS[kind].name) && this.e._simFxOn();
      const key = own ? kind + '+' : kind;
      const free = this.pool[key] || (this.pool[key] = []);
      let m = free.pop();
      if (!m) {
        const plumeIdx = src.children.indexOf(plumeSrc);
        const mesh = src.clone(true); // геометрия общая, материалы свои: каждая ступень светится по-своему
        const mats = new Map();
        const hot = [];
        const plume = [];
        const plumeGroup = plumeIdx >= 0 ? mesh.children[plumeIdx] : null;
        const take = (root, list) =>
          root.traverse((o) => {
            if (!o.isMesh) return;
            if (!mats.has(o.material)) {
              const c = o.material.clone();
              mats.set(o.material, c);
              list.push({ mat: c, op: c.opacity });
            }
            o.material = mats.get(o.material);
          });
        if (plumeGroup) take(plumeGroup, plume);
        mesh.children.forEach((c) => {
          if (c !== plumeGroup) take(c, hot);
        });
        m = { mesh, hot, plume, plumeGroup, key };
        if (own || kind === 'ballistic' || kind === 'ghadr') this.fall.dress(kind, m);
      }
      return m;
    }
    _release(b) {
      if (b.fall) this.fall.drop(b);
      this.e.simGroup.remove(b.m.mesh);
      this.pool[b.m.key].push(b.m);
    }

    _trim(free, max) {
      if (this.boosters.reduce((n, b) => n + (!!b.free === free ? 1 : 0), 0) < max) return;
      let i = free ? this.boosters.findIndex((b) => b.free && !b.id) : -1; // сначала створки: за ними никто не следит
      if (i < 0) i = this.boosters.findIndex((b) => !!b.free === free && !(b.id && b.id === this.e.focusedThreatId)); // ту, за которой следит камера, не убираем
      if (i < 0) return;
      this._release(this.boosters.splice(i, 1)[0]);
    }

    // simDt — шаг текущего кадра: ракета его уже прошла, ступень начинает двигаться со следующего
    separate(threat, pos, scale, simDt) {
      const ud = threat.mesh.userData;
      const src = ud.boosterGroup;
      this._trim(false, CFG.maxBoosters);
      src.visible = true;
      if (ud.plumeGroup) ud.plumeGroup.visible = true;
      const m = this._acquire(threat.modelType, src, ud.plumeGroup);
      src.visible = false; // ракета та же самая, видна только боевая часть
      if (ud.warheadGroup) this.noses.push({ group: ud.warheadGroup, age: 0, z: -1.7 });

      const u = this.km / 1000; // м/с → ед./с
      const back = new THREE.Vector3(0, 0, -1).applyQuaternion(threat.mesh.quaternion);
      const side = new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).cross(back).normalize();
      const path = this._makePath(threat);
      const b = {
        id: `stage-${++this.seq}`, // по нему за ступенью, а потом и за обломком следит камера
        threatId: threat.id,
        label: `Ступень ${threat.label}`,
        color: threat.color,
        m,
        kind: threat.modelType,
        path,
        base: pos.clone(),
        off: new THREE.Vector3(),
        rel: back
          .clone()
          .multiplyScalar(rnd(...CFG.kickBackMs) * u)
          .addScaledVector(side, rnd(...CFG.kickSideMs) * u),
        pos: pos.clone(),
        vel: new THREE.Vector3(),
        axis: new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-0.35, 0.35)).normalize(),
        spin: rnd(...CFG.spinRad),
        age: 0,
        fresh: true,
        heat: 0,
        scale,
        emit: 0,
        wob: rnd(0, 6)
      };
      b.spin0 = b.spin;
      b.vel.copy(this._pathVel(path, pos, this._a)).add(b.rel);
      m.mesh.position.copy(pos);
      m.mesh.quaternion.copy(threat.mesh.quaternion);
      m.mesh.scale.setScalar(scale);
      m.hot.forEach((h) => {
        if (h.mat.emissive) h.mat.emissive.setRGB(0, 0, 0);
      });
      m.plume.forEach((p) => (p.mat.opacity = p.op));
      if (m.plumeGroup) m.plumeGroup.visible = true;
      this.e.simGroup.add(m.mesh);
      this.boosters.push(b);
      if (this.e._simFxOn()) this.fall.start(threat, b);

      this._sepFlash(pos, b.vel, back, simDt);
      this._halo(threat.mesh, src, pos, back);
    }

    // Газовое гало в разреженном воздухе (_spawnVacuumHalo в engine3d.js, само отсекает высоты ниже 30 км). Только картинка
    _halo(mesh, part, pos, back) {
      const e = this.e;
      // Модель перехватчика здесь ещё стоит там, где была в прошлом кадре: берём от неё только сдвиг до стыка
      const at = e._getSeparationPlanePoint(mesh, part, mesh.position, new THREE.Vector3()).sub(mesh.position).add(pos);
      e._spawnVacuumHalo(at, back.clone().negate(), pos.y / this.km, part);
    }

    _sepFlash(pos, vel, back, simDt) {
      const u = this.km / 1000;
      // Вспышка и быстро тающее облако холодного газа; наименьший размер в пикселях держит их видимыми с орбиты
      this._emit(pos, vel, 0.3, 0.0015, 0.006, 1, 0.9, 0.7, 0.55, 0, 0, -simDt);
      this._emit(pos, vel, 0.7, 0.002, 0.03, 0.75, 0.86, 1, 0.32, 0.3, 0, -simDt);
      for (let i = 0; i < 16; i++) {
        const v = this._b
          .set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1))
          .normalize()
          .multiplyScalar(rnd(8, 34) * u)
          .addScaledVector(back, rnd(4, 20) * u)
          .add(vel);
        this._emit(pos, v, rnd(0.6, 1.5), 0.0008, rnd(0.006, 0.014), 0.84, 0.9, 0.97, 0.3, 0.75, 3, -simDt);
      }
    }

    // ---------- Перехватчики «Хец-2» и «Хец-3» ----------
    // Порядок: факел гаснет за 0,2 с → вспышка стыка и отделение → через 0,2–0,4 с зажигается следующая ступень.
    // Сам перехватчик не трогаем: читаем положение и скорость, прячем отработавшую часть
    //   parts — что отделяется, plume — гаснущий факел, next — факел следующей ступени (нет у боевого блока)
    stageInterceptor(ic, o) {
      this.sequences.push({ ic, igniteAt: 0.2 + rnd(0.2, 0.4), ...o, age: 0, done: false, mats: this._opacities(o.plume) });
    }
    _opacities(group) {
      const out = [];
      group.traverse((m) => m.isMesh && out.push({ mat: m.material, op: m.material.opacity }));
      return out;
    }
    _icVel(ic, out) {
      const e = this.e;
      const speedKmS = ic.maxSpeedKmS * e._accelFactor(ic.elapsedSim, ic.burnPlan || ic.boostSec);
      return out.copy(ic.velDir).normalize().multiplyScalar(speedKmS * this.km);
    }
    _runSequences(simDt) {
      if (!this.sequences.length) return;
      this.sequences = this.sequences.filter((s) => {
        const { ic } = s;
        if (!ic.alive) return false; // перехват или самоликвидация раньше отделения: отделять уже нечего
        if (s.shells) {
          this._separateParts({ ic, parts: s.shells, plume: null, shellsOnly: true });
          s.shells = null;
          s.age = -s.hold;
          return true;
        }
        s.age += simDt;
        if (s.age < 0) return true;
        const fade = clamp01(1 - s.age / 0.2);
        if (!s.done) {
          s.mats.forEach((m) => (m.mat.opacity = m.op * fade));
          if (s.age < 0.2) return true;
          s.done = true;
          s.plume.visible = false;
          this._separateParts(s);
          if (!s.next) return false;
        }
        if (s.age < s.igniteAt) return true;
        s.next.visible = true;
        this._ignition(s);
        return false;
      });
    }
    _separateParts(s) {
      const { ic } = s;
      const mesh = ic.mesh;
      const u = this.km / 1000;
      const vel = this._icVel(ic, new THREE.Vector3());
      const back = new THREE.Vector3(0, 0, -1).applyQuaternion(mesh.quaternion);
      s.stages = [];
      const push = rnd(2, 2.8) * u; // створки расходятся одинаково, как от пружин в разъёме
      const roll = rnd(0.45, 0.75);
      for (const kind of Object.keys(s.parts)) {
        const src = s.parts[kind];
        const part = PARTS[kind];
        this._trim(true, CFG.maxFree);
        src.visible = true;
        const m = this._acquire(kind, src, kind === 'a3-fl' || kind === 'a3-fr' ? null : s.plume);
        src.visible = false; // остаётся в иерархии перехватчика, просто не видна
        const scale = mesh.scale.x;
        const side = part.side
          ? new THREE.Vector3(part.side, 0, 0).applyQuaternion(mesh.quaternion).multiplyScalar(push)
          : new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).cross(back).normalize().multiplyScalar(rnd(0.3, 1) * u);
        const b = {
          free: true,
          part,
          m,
          kind,
          pivot: part.z * scale,
          pos: new THREE.Vector3(0, 0, part.z * scale).applyQuaternion(mesh.quaternion).add(ic.pos),
          vel: vel.clone().addScaledVector(back, (part.side ? rnd(0.8, 1.1) : rnd(2, 6)) * u).add(side),
          // Створка раскрывается носом наружу и медленно вращается дальше
          axis: part.side
            ? new THREE.Vector3(rnd(-0.12, 0.12), part.side, rnd(-0.12, 0.12)).normalize().applyQuaternion(mesh.quaternion)
            : new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize(),
          spin: part.side ? roll * rnd(0.92, 1.08) : rnd(0.5, 1.8),
          age: 0,
          fresh: false,
          heat: 0,
          scale,
          emit: 0,
          smoke: 0,
          smokeSec: part.smokeSec ? part.smokeSec * rnd(0.7, 1.1) : 0,
          wob: rnd(0, 6)
        };
        if (part.name && this.e._simFxOn()) {
          // Тот же реестр, что у ступеней баллистических ракет: свой ID, ID ракеты, имя, точка на карте
          b.id = `stage-${++this.seq}`;
          b.threatId = ic.id;
          b.label = part.name;
          b.color = '#B5BDC4';
        }
        b.spin0 = b.spin;
        m.mesh.quaternion.copy(mesh.quaternion);
        if (b.id) this.fall.startFree(ic, b); // дальше та же механика, что у ступени «Гадр»
        m.mesh.scale.setScalar(scale);
        m.hot.forEach((h) => h.mat.emissive && h.mat.emissive.setRGB(0, 0, 0));
        if (m.plumeGroup) m.plumeGroup.visible = false; // погас ещё на ракете
        this.e.simGroup.add(m.mesh);
        this.boosters.push(b);
        if (!part.side) s.stages.push(b);
      }
      if (s.recenter) this.noses.push({ group: s.recenter.group, age: 0, z: s.recenter.z, grow: s.recenter.grow });
      if (s.shellsOnly) return;
      this._sepFlash(ic.pos, vel, back, 0); // перехватчик в этом кадре уже сдвинулся
      if (s.ring) this._ring(ic.pos, vel, back);
      const kind = Object.keys(s.parts)[0];
      if (HALO_PARTS.has(kind)) this._halo(mesh, s.parts[kind], ic.pos, back);
    }
    // Запуск следующей ступени: вспышка, искры и удар струи, который подталкивает пустую ступень
    _ignition(s) {
      const { ic } = s;
      const u = this.km / 1000;
      const vel = this._icVel(ic, new THREE.Vector3());
      const back = new THREE.Vector3(0, 0, -1).applyQuaternion(ic.mesh.quaternion);
      const at = this._a.copy(ic.pos).addScaledVector(back, 0.0006).clone();
      const size = s.sparkScale || 1; // у небольшой ракеты искры и вспышка мельче
      this._emit(at, vel, 0.28, 0.0018 * size, 0.006 * size, 1, 0.9, 0.68, 0.55, 0, 0);
      for (let i = 0; i < 26; i++) {
        const v = new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize().multiplyScalar(rnd(5, 45) * u);
        v.addScaledVector(back, rnd(40, 190) * u).add(vel);
        const k = Math.random();
        this._emit(at, v, rnd(0.15, 0.5), rnd(0.0003, 0.0007) * size, 0.0002 * size, 1, 0.62 + 0.3 * k, 0.25 + 0.4 * k, 0.9, 0, 0);
      }
      for (const b of s.stages) {
        if (b.dead) continue;
        b.vel.addScaledVector(back, rnd(4, 8) * u);
        if (b.fall) this.fall.rebase(b);
      }
    }

    // Кольцо газа, разлетающееся в пустоте: плоское кольцо поперёк оси, мягкое с обоих краёв
    _buildRings() {
      const geo = new THREE.PlaneGeometry(2, 2);
      this.rings = [];
      for (let i = 0; i < 6; i++) {
        const mat = new THREE.ShaderMaterial({
          uniforms: { uK: { value: 0 } },
          vertexShader: `
            #include <common>
            #include <logdepthbuf_pars_vertex>
            varying vec2 vP;
            void main() { vP = position.xy; vec4 mvPosition = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition; 
              #include <logdepthbuf_vertex>
            }`,
          fragmentShader: `
            #include <common>
            #include <logdepthbuf_pars_fragment>
            uniform float uK; varying vec2 vP;
            void main() {
              #include <logdepthbuf_fragment>
              float r = length(vP), a = atan(vP.y, vP.x);
              float w = mix(0.34, 0.2, uK);
              float ring = exp(-pow((r - 0.72 + 0.02 * sin(a * 5.0) + 0.015 * sin(a * 11.0 + 2.0)) / w, 2.0) * 3.0) * smoothstep(1.0, 0.86, r);
              float haze = 0.35 * smoothstep(0.8, 0.0, r) * (1.0 - uK);
              float al = (ring * (0.8 + 0.2 * sin(a * 7.0 + 1.0)) + haze) * 0.5 * pow(1.0 - uK, 1.6);
              if (al < 0.003) discard;
              gl_FragColor = vec4(vec3(0.72, 0.84, 1.0) * al, al * 0.35);
            }`,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.CustomBlending,
          blendSrc: THREE.OneFactor,
          blendDst: THREE.OneMinusSrcAlphaFactor
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.frustumCulled = false;
        mesh.renderOrder = 23;
        mesh.visible = false;
        this.e.scene.add(mesh);
        this.rings.push({ mesh, age: 9, vel: new THREE.Vector3() });
      }
    }
    _ring(pos, vel, axis) {
      const r = this.rings.reduce((a, b) => (b.age > a.age ? b : a));
      r.age = 0;
      r.vel.copy(vel);
      r.mesh.position.copy(pos);
      r.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis);
      r.fresh = true;
    }
    _stepRings(simDt) {
      for (const r of this.rings) {
        if (r.age > 1.1) continue;
        if (r.fresh) r.fresh = false;
        else {
          r.age += simDt;
          r.mesh.position.addScaledVector(r.vel, simDt);
        }
        const k = clamp01(r.age / 1.1);
        r.mesh.material.uniforms.uK.value = k;
        r.mesh.scale.setScalar(0.0008 + 0.03 * (1 - Math.pow(1 - k, 2)));
      }
    }

    // Маневровые двигатели боевого блока: короткая боковая струя, когда он доворачивает. Наведение только читаем
    _divertJets(simDt) {
      if (simDt > 0.2) return;
      const u = this.km / 1000;
      for (const ic of this.e.interceptors) {
        if (!ic.alive || !ic.stage2Sep || !ic.velDir) continue;
        const j = ic._jet || (ic._jet = { dir: ic.velDir.clone(), wait: 0.4, turn: new THREE.Vector3() });
        j.turn.multiplyScalar(Math.exp(-simDt * 2)).add(ic.velDir).sub(j.dir);
        j.dir.copy(ic.velDir);
        j.wait -= simDt;
        if (j.wait > 0 || j.turn.length() < 2e-5) continue;
        j.wait = rnd(0.18, 0.7);
        if (this.e.camera.position.distanceTo(ic.pos) > 0.3) continue;
        const vel = this._icVel(ic, new THREE.Vector3());
        const jet = j.turn.clone().addScaledVector(ic.velDir, -j.turn.dot(ic.velDir));
        if (jet.lengthSq() < 1e-14) continue;
        jet.normalize().negate(); // газ летит против поворота
        const from = ic.pos.clone().addScaledVector(jet, 0.00008);
        for (let i = 0; i < 16; i++) {
          const v = new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(2.2 * u).addScaledVector(jet, rnd(8, 46) * u).add(vel);
          this._emit(from, v, rnd(0.08, 0.2), 0.0001, 0.0005, 0.8, 0.9, 1, 0.5, 0.15, 0);
        }
        j.turn.set(0, 0, 0);
      }
    }

    // ---------- Обломки ----------
    _buildDebris() {
      const geo = new THREE.TetrahedronGeometry(1, 0);
      this.debrisMesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff }), CFG.maxDebris);
      this.debrisMesh.count = 0;
      this.debrisMesh.frustumCulled = false;
      this.debrisMesh.renderOrder = 20;
      this.debrisMesh.setColorAt(0, new THREE.Color(1, 1, 1));
      this.e.scene.add(this.debrisMesh);
    }
    _breakUp(b) {
      const n = 3 + Math.floor(Math.random() * 3);
      const u = this.km / 1000;
      let main = null;
      for (let i = 0; i < n; i++) {
        if (this.debris.length >= CFG.maxDebris) this.debris.shift();
        const life = rnd(...CFG.debrisLife);
        const d = {
          pos: b.pos.clone(),
          vel: new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize().multiplyScalar(rnd(5, 25) * u).add(b.vel),
          beta: rnd(...CFG.debrisBeta),
          size: rnd(0.0002, 0.00055),
          axis: new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize(),
          spin: rnd(2, 7),
          ang: 0,
          age: 0,
          life,
          emit: 0
        };
        this.debris.push(d);
        if (!main || d.life > main.life) main = d;
      }
      // Камера ведёт самый живучий обломок: он гаснет последним, поэтому кадр не перескакивает между обломками
      if (b.id) main.stage = b;
      this._emit(b.pos, b.vel, 0.6, 0.004, 0.02, 1, 0.8, 0.45, 0.9, 0, 14);
    }

    // ---------- Искры, плазма, дым, газ: один буфер и один вызов отрисовки ----------
    _buildParticles() {
      const n = CFG.maxParticles;
      const g = new THREE.BufferGeometry();
      const mk = (name, size) => {
        const a = new THREE.BufferAttribute(new Float32Array(n * size), size);
        a.setUsage(THREE.DynamicDrawUsage);
        g.setAttribute(name, a);
        return a;
      };
      this.pa = {
        position: mk('position', 3),
        aVel: mk('aVel', 3),
        aTime: mk('aTime', 2),  // рождение, срок жизни
        aSize: mk('aSize', 3),  // размер в начале и в конце, наименьший в пикселях
        aColor: mk('aColor', 4),
        aSmoke: mk('aSmoke', 1) // 0 — светится, 1 — заслоняет
      };
      this.pHead = 0;
      this.pDirty = false;
      this.pUniforms = { uClock: { value: 0 }, uPx: { value: 1 }, uFade: { value: 0 }, uTex: { value: this.e.glowTex } };
      const mat = new THREE.ShaderMaterial({
        uniforms: this.pUniforms,
        vertexShader: `
          #include <common>
          #include <logdepthbuf_pars_vertex>
          attribute vec3 aVel; attribute vec2 aTime; attribute vec3 aSize; attribute vec4 aColor; attribute float aSmoke;
          uniform float uClock, uPx, uFade;
          varying vec4 vCol; varying float vSmoke;
          void main() {
            float age = uClock - aTime.x;
            float k = age / max(aTime.y, 1e-4);
            if (k < 0.0 || k >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vCol = vec4(0.0); vSmoke = 0.0; return; }
            vec4 mvPosition = modelViewMatrix * vec4(position + aVel * age, 1.0);
            gl_Position = projectionMatrix * mvPosition;
            #include <logdepthbuf_vertex>
            float px = mix(aSize.x, aSize.y, sqrt(k)) * uPx / max(-mvPosition.z, 1e-6);
            float mn = abs(aSize.z); // со знаком минус — след для дальнего вида: вблизи он распадался бы на ровную цепочку точек
            gl_PointSize = clamp(max(px, mn), 1.0, 220.0);
            // Издалека следы сжимаются в несколько пикселей: гасим каждую искру, чтобы они не сливались в белое пятно
            float far = clamp(px / max(mn, 1e-3), 0.35, 1.0);
            if (aSize.z < 0.0) far *= 1.0 - smoothstep(mn, mn * 3.0, px);
            // Искры и мелкие осколки меньше пикселя растворяются; дым, далёкий след и вспышка разделения остаются
            if (uFade > 0.5 && aSmoke < 0.5 && aSize.z >= 0.0 && mn < 5.0) far *= smoothstep(0.03, 0.55, px);
            if (uFade > 0.5 && aSize.z < 0.0) far *= smoothstep(0.03, 0.55, px); // без нижнего предела: с десятков километров искры складывались в яркую точку
            // Вблизи огромные искры не должны застилать кадр
            vCol = vec4(aColor.rgb, aColor.a * (1.0 - k) * (1.0 - 0.4 * k) * far * (1.0 - 0.75 * smoothstep(60.0, 220.0, px)));
            vSmoke = aSmoke;
          }`,
        fragmentShader: `
          #include <common>
          #include <logdepthbuf_pars_fragment>
          uniform sampler2D uTex; varying vec4 vCol; varying float vSmoke;
          void main() {
            #include <logdepthbuf_fragment>
            float a = texture2D(uTex, gl_PointCoord).a * vCol.a;
            if (a < 0.003) discard;
            gl_FragColor = vec4(vCol.rgb * a, a * vSmoke);
          }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor
      });
      this.points = new THREE.Points(g, mat);
      this.points.frustumCulled = false;
      this.points.renderOrder = 24; // поверх карты, облаков и лимба, как искры взрывов
      this.points.visible = false;
      this.e.scene.add(this.points);
    }
    _emit(p, v, life, s0, s1, r, g, b, alpha, smoke, minPx, ageSec = 0) {
      const i = this.pHead;
      this.pHead = (i + 1) % CFG.maxParticles;
      const A = this.pa;
      const birth = this.clock - ageSec;
      A.position.setXYZ(i, p.x, p.y, p.z);
      A.aVel.setXYZ(i, v.x, v.y, v.z);
      A.aTime.setXY(i, birth, life);
      A.aSize.setXYZ(i, s0, s1, minPx);
      A.aColor.setXYZW(i, r, g, b, alpha);
      A.aSmoke.setX(i, smoke);
      this.lastDeath = Math.max(this.lastDeath, birth + life);
      this.pDirty = true;
    }
    // Рваный след: искры и плазма, за ними дым. Точки ложатся вдоль всего пройденного за шаг пути
    _trail(o, from, dt, heat, wide, left) {
      const h = o.hist || (o.hist = [{ x: from.x, y: from.y, z: from.z, age: 0 }]);
      for (const p of h) p.age += dt;
      h.push({ x: o.pos.x, y: o.pos.y, z: o.pos.z, age: 0 });
      while (h.length > 2 && (h[1].age > CFG.streakSec || h.length > 60)) h.shift();
      if (heat < 0.06) return;
      o.emit += dt * (14 + 46 * heat);
      const n = Math.min(12, Math.floor(o.emit));
      o.emit -= Math.floor(o.emit);
      const c = this._c;
      // Сплошной огненный хвост рисует лента (_drawStreaks), здесь только редкие мелкие искры и дым позади неё
      for (let i = 0; i < n; i++) {
        const k = Math.random();
        const p = this._a.copy(o.pos).lerp(from, k);
        const spread = wide * rnd(0.001, 0.004);
        const v = this._b.copy(o.vel).multiplyScalar(rnd(0.02, 0.22));
        v.x += rnd(-spread, spread);
        v.y += rnd(-spread, spread);
        v.z += rnd(-spread, spread);
        const flick = rnd(0.45, 1);
        const age = left + k * dt;
        if (i % 4 === 3) {
          this._emit(p, v, rnd(1.6, 3.2), 0.002, 0.012 * wide, 0.42, 0.38, 0.36, 0.16 * heat, 0.9, 1.5, age);
        } else {
          this._heatColor(clamp01(heat * rnd(0.6, 1.1)), c);
          this._emit(p, v, rnd(0.5, 1.9), 0.0018 * wide * flick, 0.0006, c.r, c.g, c.b, 0.75 * heat * flick, 0, -2.5, age);
        }
      }
    }

    // ---------- Шаг симуляции ----------
    update(simDt) {
      if (simDt > 0) {
        this.clock += simDt;
        // Не больше ~50° за кадр: на большом ускорении видно быстрое вращение, а не хаотичные скачки
        this.spinView = Math.min(1, 0.9 / (CFG.spinMaxRad * simDt));
        const steps = Math.min(120, Math.max(1, Math.ceil(simDt / CFG.stepSec)));
        const dt = simDt / steps;
        for (let s = 0; s < steps; s++) {
          const left = simDt - (s + 1) * dt;
          if (this.boosters.length) this._stepBoosters(dt, left);
          if (this.debris.length) this._stepDebris(dt, left);
        }
        for (const b of this.boosters) b.fresh = false;
        this.fall.update(simDt);
        this._runSequences(simDt);
        this._stepRings(simDt);
        this._divertJets(simDt);
        for (const n of this.noses) {
          n.age += simDt;
          const k = clamp01(n.age / 3);
          const e = k * k * (3 - 2 * k);
          n.group.position.z = n.z * e;
          if (n.grow) n.group.children[0].scale.setScalar(n.grow + (1 - n.grow) * e);
        }
        this.noses = this.noses.filter((n) => n.age < 3);
      }
    }

    _stepBoosters(dt, left) {
      let dead = false;
      const from = new THREE.Vector3();
      const dv = new THREE.Vector3();
      for (const b of this.boosters) {
        if (b.fresh || b.fall) continue;
        from.copy(b.pos);
        b.age += dt;
        if (b.free) {
          this._stepFree(b, from, dv, dt, left);
          if (b.dead) dead = true;
          continue;
        }
        const p = b.path;
        p.elapsedSim += dt;
        p.t += this._pathRate(p, b.base) * dt;
        b.base.copy(this.e._threatPosAt(p, Math.min(1, p.t)));
        this._pathVel(p, b.base, b.vel).add(b.rel);

        const rho = this._rho(b.pos.y / this.km);
        this._drag(b.vel, rho, CFG.boosterBeta, dt, dv);
        b.rel.add(dv);
        b.vel.add(dv);
        b.off.addScaledVector(b.rel, dt);
        b.pos.copy(b.base).add(b.off);
        const ms = (b.vel.length() / this.km) * 1000;
        this._tumble(b, 0.5 * rho * ms * ms, b.pos.y / this.km, dt);
        const falling = b.vel.y < 0;
        // На подъёме после отделения раскаляться нечему: нагрев плавно включается на спуске
        const want = falling ? this._heat(rho, b.vel) : 0;
        b.heat += (want - b.heat) * Math.min(1, dt * 1.6);
        this._trail(b, from, dt, b.heat, 1.4, left);

        const altKm = b.pos.y / this.km;
        if (falling && (altKm < CFG.breakMinAltKm || (altKm < CFG.breakMaxAltKm && 0.5 * rho * ms * ms > CFG.breakQ))) {
          this._breakUp(b);
          b.dead = dead = true;
        } else if (p.t >= 0.995 || b.pos.y <= 0 || (altKm < 6 && b.pos.y <= this.e.getTerrainY(b.pos.x, b.pos.z))) {
          b.dead = dead = true;
        }
      }
      if (dead) {
        this.boosters.forEach((b) => b.dead && this._release(b));
        this.boosters = this.boosters.filter((b) => !b.dead);
      }
    }

    // Ступень перехватчика: готовой дуги у неё нет, летит по скорости отделения, гравитации и торможению
    _stepFree(b, from, dv, dt, left) {
      const alt0 = b.pos.y / this.km;
      const rho = this._rho(alt0);
      b.vel.add(this._drag(b.vel, rho, b.part.beta, dt, dv));
      b.vel.y -= 0.0098 * this.km * dt;
      b.pos.addScaledVector(b.vel, dt);
      const ms = (b.vel.length() / this.km) * 1000;
      const q = 0.5 * rho * ms * ms;
      this._tumble(b, Math.min(q, 1500), alt0, dt);
      if (b.smokeSec) this._residualSmoke(b, dt);

      const altKm = b.pos.y / this.km;
      if (b.part.burns) {
        const want = b.vel.y < 0 && altKm < 75 ? this._heat(rho, b.vel) : 0;
        b.heat += (want - b.heat) * Math.min(1, dt * 1.6);
        this._trail(b, from, dt, b.heat, 0.7, left);
        if (b.vel.y < 0 && (altKm < CFG.breakMinAltKm || (altKm < CFG.breakMaxAltKm && q > CFG.breakQ))) {
          if (!b.part.side) this._breakUp(b);
          b.dead = true;
        }
      } else if (altKm <= 0 || (altKm < 6 && b.pos.y <= this.e.getTerrainY(b.pos.x, b.pos.z))) {
        b.dead = true;
      }
    }
    // Тлеющее топливо: слабый дым из сопла, при кувыркании ложится спиралью
    // Остатки топлива ещё несколько секунд дымят: путь запоминается, лента рисуется в _smokeStreak
    _residualSmoke(b, dt) {
      const w = b.wake || (b.wake = []);
      for (const p of w) p.age += dt;
      while (w.length && w[0].age > CFG.wakeSec) w.shift();
      b.wakeGap = (b.wakeGap || 0) + dt;
      if (b.age >= b.smokeSec) return;
      // Последняя точка едет вместе со ступенью, чтобы дым не отставал от сопла
      if (w.length > 1 && b.wakeGap < 0.04) w.pop();
      else b.wakeGap = 0;
      w.push({ x: b.pos.x, y: b.pos.y, z: b.pos.z, age: 0 });
    }
    _smokeStreak(b) {
      const w = b.wake;
      if (!w || w.length < 2 || this.smokesUsed >= CFG.maxSmokes) return;
      const fade = clamp01(1.25 - b.age / b.smokeSec);
      if (fade <= 0) return;
      const i = this.smokesUsed++;
      const s = this.smokes[i] || (this.smokes[i] = this.e._makeRibbonLayer(24, this.e.reentrySmokeTex, THREE.NormalBlending, 20));
      const pts = [];
      for (let k = 0; k < 24; k++) pts.push(this._histAt(w, 1 - Math.pow(1 - k / 23, 2.1), CFG.wakeSec));
      const fit = this._fitWidth(0.0006, b.pos);
      this.e._fillSmoothRibbon(s, pts, this.e.camera.position, (u) => fit.w * (0.7 + 7 * Math.pow(1 - u, 0.8)) * Math.sqrt(clamp01(u / 0.3)) * Math.min(1, 0.25 + (1 - u) * 12), () => [0.8, 0.81, 0.84]);
      s.mat.opacity = 0.75 * fade * fit.dim;
      s.mesh.visible = true;
    }

    // Вращение: в пустоте ось и скорость постоянны; ниже ~70 км напор воздуха раскручивает трубу в плоский штопор с биением
    _tumble(b, q, altKm, dt) {
      const k = clamp01(q / 1500) * clamp01((74 - altKm) / 9);
      if (k > 0) {
        const max = b.free ? 1.8 : CFG.spinMaxRad;
        const want = b.spin0 + (max - b.spin0) * Math.pow(k, 0.7);
        b.spin += (want - b.spin) * Math.min(1, dt * 1.1);
        // Ось уходит поперёк корпуса, а срывы потока её понемногу раскачивают
        const long = this._s.set(0, 0, 1).applyQuaternion(b.m.mesh.quaternion);
        b.axis.addScaledVector(long, -b.axis.dot(long) * Math.min(1, dt * 0.8 * k));
        b.wob += dt * (1.3 + 2 * k);
        b.axis.x += Math.sin(b.wob * 1.7) * 0.5 * k * dt;
        b.axis.y += Math.sin(b.wob * 2.3 + 1) * 0.5 * k * dt;
        b.axis.z += Math.sin(b.wob * 1.1 + 2) * 0.5 * k * dt;
        b.axis.normalize();
      }
      b.m.mesh.quaternion.premultiply(this._q.setFromAxisAngle(b.axis, b.spin * dt * this.spinView));
    }

    _stepDebris(dt, left) {
      const from = new THREE.Vector3();
      const dv = new THREE.Vector3();
      let dead = false;
      for (const d of this.debris) {
        from.copy(d.pos);
        d.age += dt;
        d.ang += d.spin * dt;
        this._drag(d.vel, this._rho(d.pos.y / this.km), d.beta, dt, dv);
        d.vel.add(dv);
        d.vel.y -= 0.0098 * this.km * dt;
        d.pos.addScaledVector(d.vel, dt);
        d.glow = clamp01(1.25 * (1 - d.age / d.life));
        if (d.small) d.glow *= 0.62; // оплавленная капля: оранжевая, без белого ядра
        this._trail(d, from, dt, d.glow, d.small ? 0.12 : 1, left);
        if (d.age >= d.life || d.pos.y <= 0) d.dead = dead = true;
      }
      if (dead) this.debris = this.debris.filter((d) => !d.dead);
    }

    // ---------- Огненные ленты: сплошной хвост, повёрнутый к камере, без отдельных искр ----------
    _streak() {
      if (this.streaksUsed >= CFG.maxStreaks) return null;
      const i = this.streaksUsed++;
      return this.streaks[i] || (this.streaks[i] = this.e._makeRibbonLayer(24, this.e.reentryRibbonTex, THREE.AdditiveBlending, 21));
    }
    // Издалека лента не тоньше 1,3 пикселя, но во столько же раз бледнее: не мерцает и не слепит
    _fitWidth(half, pos) {
      const cam = this.e.camera;
      const perPx = (2 * Math.tan((cam.fov * Math.PI) / 360) * cam.position.distanceTo(pos)) / this.e.renderer.domElement.height;
      const w = Math.max(half, perPx * 0.65);
      return { w, dim: Math.pow(half / w, 0.6) };
    }
    // Точка на записанном пути тела: f = 0 хвост, 1 само тело
    _histAt(h, f, sec = CFG.streakSec) {
      const oldest = Math.min(sec, h[0].age);
      const age = oldest * (1 - f);
      let i = h.length - 1;
      while (i > 0 && h[i - 1].age < age) i--;
      if (i === 0) return new THREE.Vector3(h[0].x, h[0].y, h[0].z);
      const a = h[i - 1];
      const b = h[i];
      const k = clamp01((a.age - age) / Math.max(1e-6, a.age - b.age));
      return new THREE.Vector3(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k);
    }
    _bodyStreak(o, heat, half, sec) {
      if (heat < 0.08 || !o.hist || o.hist.length < 2) return;
      const s = this._streak();
      if (!s) return;
      const pts = [];
      for (let i = 0; i < 24; i++) pts.push(this._histAt(o.hist, 1 - Math.pow(1 - i / 23, 2.1), sec));
      const { w, dim } = this._fitWidth(half * (0.6 + 0.5 * heat), o.pos);
      const c = this._c;
      this.e._fillSmoothRibbon(
        s,
        pts,
        this.e.camera.position,
        (u) => w * (0.25 + 1.3 * Math.pow(Math.sin(Math.min(1, u * 0.96) * Math.PI * 0.86), 0.8)),
        (u) => {
          this._heatColor(clamp01(heat * (0.35 + 0.85 * u)), c);
          return [c.r, c.g, c.b];
        }
      );
      s.mat.opacity = Math.min(0.95, 1.25 * heat) * Math.max(0.32, Math.pow(dim, 0.55));
      s.mesh.visible = true;
    }

    // Боевая часть на 70–30 км: разгорающаяся плазма, которая ниже 30 км без шва переходит в прежний плазменный след.
    // Прежний след не тронут: здесь лишь добавка, и к 20 км она сходит на нет
    _warheadStreak(t) {
      if (!t.alive || !t.stageSeparated || t.t < 0.5 || !t.currentPos) return;
      const alt = t.currentPos.y / this.km;
      if (alt > 70 || alt < 20) return;
      const ease = (x) => x * x * (3 - 2 * x);
      const k = ease(clamp01((70 - alt) / 38)) * ease(clamp01((alt - 20) / 10)) * clamp01((t.currentSpeedKmS - 0.8) / 1.2);
      const camKm = this.e.camera.position.distanceTo(t.currentPos) / this.km;
      const vis = k * Math.pow(clamp01((150 - camKm) / 100), 1.45);
      if (vis < 0.004) return;
      const shahab = t.modelType === 'ballistic';

      // Обтекание носа — та же коническая оболочка, что и у прежнего эффекта
      const fx = t.mesh && t.mesh.userData ? t.mesh.userData.reentryFX : null;
      if (fx) {
        fx.bowMat.opacity = (fx.group.visible ? fx.bowMat.opacity : 0) + 0.55 * vis;
        fx.group.visible = true;
      }
      const s = this._streak();
      if (!s) return;
      const e = this.e;
      const speed = Math.max(1e-5, this._pathVel(t, t.currentPos, this._b).length());
      const fwd = this._a.copy(this._b).normalize();
      const tPerUnit = this._pathRate(t, t.currentPos) / speed;
      const len = (shahab ? 0.3 : 0.2) * (0.25 + 0.75 * k);
      const pts = [];
      for (let i = 0; i < 23; i++) {
        const back = len * Math.pow(1 - i / 23, 2.1); // к корпусу точки гуще: свечение начинается у самого носа
        pts.push(e._threatPosAt(t, Math.max(0.5, t.t - back * tPerUnit)));
      }
      pts.push(t.currentPos.clone().addScaledVector(fwd, shahab ? 0.00078 : 0.00115));
      const { w, dim } = this._fitWidth(shahab ? 0.0004 : 0.00033, t.currentPos);
      e._fillSmoothRibbon(
        s,
        pts,
        e.camera.position,
        (u) => w * (0.3 + 1.3 * Math.pow(Math.sin(u * Math.PI * 0.82), 0.75)),
        // Разреженный воздух светится розовато-оранжевым, у носа светлее
        (u) => [0.8 + 0.2 * u, 0.2 + 0.52 * Math.pow(u, 1.4), 0.12 + 0.36 * Math.pow(u, 1.8)]
      );
      s.mat.opacity = 0.5 * vis * dim;
      s.mesh.visible = true;
    }
    _drawStreaks() {
      this.streaksUsed = 0;
      this.smokesUsed = 0;
      for (const b of this.boosters) {
        if (b.fall) { if (b.wake) this._smokeStreak(b); continue; }
        this._bodyStreak(b, b.heat, b.free ? 0.0003 : 0.00075);
        if (b.wake) this._smokeStreak(b);
      }
      for (let i = this.smokesUsed; i < this.smokes.length; i++) this.smokes[i].mesh.visible = false;
      for (const r of this.rings) r.mesh.visible = r.age < 1.1;
      for (const d of this.debris) this._bodyStreak(d, d.glow || 0, d.small ? d.size * 0.9 : 0.0003 + d.size * 0.6, d.small ? 0.012 : undefined);
      for (const t of this.e.threats) this._warheadStreak(t);
      for (let i = this.streaksUsed; i < this.streaks.length; i++) this.streaks[i].mesh.visible = false;
    }

    // ---------- Для камеры слежения ----------
    // Целая ступень или её главный обломок; null — ничего не осталось
    find(id) {
      if (!id) return null;
      const b = this.boosters.find((x) => x.id === id);
      if (b) return { stage: b, body: b, broken: false };
      const q = this.fall.fragmentOf(id);
      if (q) return { stage: q.stage, body: q, broken: true };
      const d = this.debris.find((x) => x.stage && x.stage.id === id);
      return d ? { stage: d.stage, body: d, broken: true } : null;
    }
    // Последняя ступень этой ракеты или этого перехватчика
    findByThreat(threatId) {
      for (let i = this.boosters.length - 1; i >= 0; i--) if (this.boosters[i].id && this.boosters[i].threatId === threatId) return this.boosters[i].id;
      const d = this.debris.find((x) => x.stage && x.stage.threatId === threatId);
      return d ? d.stage.id : null;
    }
    list() {
      const out = this.boosters.filter((b) => b.id).map((b) => ({ stage: b, body: b, broken: false }));
      this.debris.forEach((d) => d.stage && out.push({ stage: d.stage, body: d, broken: true }));
      return out;
    }

    // Все ступени, которые можно выбрать щелчком
    pickables() {
      return this.fall.pickables();
    }

    // Осколочное поле БЧ: быстрые искры конусом от точки подрыва к цели
    fragBurst(pos, dir, vel, k) {
      const u = this.km / 1000, n = Math.round(30 + 30 * k);
      for (let i = 0; i < n; i++) {
        const v = new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize().multiplyScalar(0.55).add(dir).normalize().multiplyScalar(rnd(900, 1700) * u).addScaledVector(vel, 0.35);
        const c = Math.random();
        this._emit(pos, v, rnd(0.12, 0.34), rnd(0.0001, 0.00028), 0.00006, 1, 0.72 + 0.24 * c, 0.36 + 0.4 * c, 0.95, 0, 0.9, 0);
      }
    }

    // ---------- Кадр ----------
    // Вызывается, когда камера уже стоит на месте этого кадра: на ×50–×100 за кадр пролетаются километры
    draw() {
      const cam = this.e.camera;
      this._drawStreaks();
      this.fall.drawTrails();
      if (this.warm > 0) {
        this.warm--;
        this.points.visible = this.debrisMesh.visible = true;
        this.rings[0].mesh.visible = this.warm > 0;
        return;
      }
      for (const b of this.boosters) {
        if (b.fall) { this.fall.drawBody(b); continue; }
        const mesh = b.m.mesh;
        mesh.position.copy(b.pos);
        if (b.free) mesh.position.sub(this._a.set(0, 0, b.pivot).applyQuaternion(mesh.quaternion));
        mesh.visible = cam.position.distanceTo(b.pos) < 1.2 || (!!b.id && b.id === this.e.focusedThreatId);
        if (!mesh.visible) continue;
        const plume = b.free ? 0 : Math.max(0, 1 - b.age / CFG.plumeFadeSec);
        if (b.m.plumeGroup) b.m.plumeGroup.visible = plume > 0.01;
        b.m.plume.forEach((p) => (p.mat.opacity = p.op * plume));
        this._heatColor(b.heat, this._c).multiplyScalar(clamp01(b.heat * 1.6));
        b.m.hot.forEach((h) => h.mat.emissive && h.mat.emissive.copy(this._c));
      }
      const dm = this.debrisMesh, fade = this.e._simFxOn && this.e._simFxOn(), pxK = this.e.renderer.domElement.height / (2 * Math.tan((cam.fov * Math.PI) / 360));
      this.debris.forEach((d, i) => {
        let far = 1; // издалека раскалённый кусок меньше пикселя растворяется
        if (fade) { const k = clamp01((2 * d.size * pxK / Math.max(1e-6, cam.position.distanceTo(d.pos)) - 0.03) / 0.52); far = k * k * (3 - 2 * k); }
        this._q.setFromAxisAngle(d.axis, d.ang);
        this._m.compose(d.pos, this._q, this._s.setScalar(d.size * Math.max(0.05, d.glow) * far));
        dm.setMatrixAt(i, this._m);
        dm.setColorAt(i, this._heatColor(d.glow, this._c));
      });
      dm.count = this.debris.length;
      dm.visible = dm.count > 0;
      if (dm.count) {
        dm.instanceMatrix.needsUpdate = true;
        dm.instanceColor.needsUpdate = true;
      }

      this.points.visible = this.clock < this.lastDeath;
      if (this.points.visible) {
        const h = this.e.renderer.domElement.height;
        this.pUniforms.uTex.value = this.e.glowTex; // к моменту создания модуля текстуры ещё нет
        this.pUniforms.uClock.value = this.clock;
        this.pUniforms.uFade.value = this.e._simFxOn && this.e._simFxOn() ? 1 : 0;
        this.pUniforms.uPx.value = h / (2 * Math.tan((cam.fov * Math.PI) / 360));
        if (this.pDirty) {
          Object.values(this.pa).forEach((a) => (a.needsUpdate = true));
          this.pDirty = false;
        }
      } else if (this.clock > 600 && !this.boosters.length && !this.debris.length) {
        this._resetParticles(); // счётчик не растёт бесконечно: точности float хватает всегда
      }
    }
    _resetParticles() {
      this.clock = 0;
      this.lastDeath = 0;
      this.pa.aTime.array.fill(-1);
      for (let i = 0; i < CFG.maxParticles; i++) this.pa.aTime.array[i * 2 + 1] = 0;
      this.pa.aTime.needsUpdate = true;
      this.points.visible = false;
    }

    clear() {
      this.boosters.forEach((b) => this._release(b));
      this.boosters = [];
      this.fall.clear();
      this.debris = [];
      this.noses = [];
      this.sequences = [];
      this.rings.forEach((r) => ((r.age = 9), (r.mesh.visible = false)));
      this._resetParticles();
      this.debrisMesh.count = 0;
      this.debrisMesh.visible = false;
      this.streaks.forEach((s) => (s.mesh.visible = false));
      this.smokes.forEach((s) => (s.mesh.visible = false));
    }
  }

  SpentStageManager.PARTS = PARTS;
  window.SpentStageManager = SpentStageManager;
})();
