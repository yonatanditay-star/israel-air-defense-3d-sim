// Отработавшие ступени «Гадр» и «Шахаб-3»: полёт после отделения, торможение, нагрев, разрушение на обломки.
// Чисто визуальный слой. Ракеты он только читает; в списки целей и перехватчиков ничего не добавляет,
// поэтому радары, наведение и вероятности перехвата о ступенях не знают.
(function () {
  const CFG = {
    maxBoosters: 24,
    maxDebris: 96,
    maxParticles: 3000,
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
      this._buildDebris();
      this._buildParticles();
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
      return Math.sqrt(clamp01((rho * ms * ms * ms) / CFG.fluxFull));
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
      const free = this.pool[kind] || (this.pool[kind] = []);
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
        m = { mesh, hot, plume, plumeGroup };
      }
      return m;
    }
    _release(b) {
      this.e.simGroup.remove(b.m.mesh);
      this.pool[b.kind].push(b.m);
    }

    // simDt — шаг текущего кадра: ракета его уже прошла, ступень начинает двигаться со следующего
    separate(threat, pos, scale, simDt) {
      const ud = threat.mesh.userData;
      const src = ud.boosterGroup;
      if (this.boosters.length >= CFG.maxBoosters) {
        this._release(this.boosters.shift());
      }
      src.visible = true;
      if (ud.plumeGroup) ud.plumeGroup.visible = true;
      const m = this._acquire(threat.modelType, src, ud.plumeGroup);
      src.visible = false; // ракета та же самая, видна только боевая часть
      if (ud.warheadGroup) this.noses.push({ group: ud.warheadGroup, age: 0 });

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

      // Вспышка и быстро тающее облако холодного газа; наименьший размер в пикселях держит их видимыми с орбиты
      this._emit(pos, b.vel, 0.35, 0.0015, 0.007, 1, 0.93, 0.74, 0.95, 0, 16, -simDt);
      this._emit(pos, b.vel, 0.7, 0.002, 0.03, 0.75, 0.86, 1, 0.4, 0.3, 22, -simDt);
      for (let i = 0; i < 16; i++) {
        const v = this._b
          .set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1))
          .normalize()
          .multiplyScalar(rnd(8, 34) * u)
          .addScaledVector(back, rnd(4, 20) * u)
          .add(b.vel);
        this._emit(pos, v, rnd(0.6, 1.5), 0.0008, rnd(0.006, 0.014), 0.84, 0.9, 0.97, 0.3, 0.75, 3, -simDt);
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
      main.stage = b;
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
      this.pUniforms = { uClock: { value: 0 }, uPx: { value: 1 }, uTex: { value: this.e.glowTex } };
      const mat = new THREE.ShaderMaterial({
        uniforms: this.pUniforms,
        vertexShader: `
          #include <common>
          #include <logdepthbuf_pars_vertex>
          attribute vec3 aVel; attribute vec2 aTime; attribute vec3 aSize; attribute vec4 aColor; attribute float aSmoke;
          uniform float uClock, uPx;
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
            float far = clamp(px / max(mn, 1e-3), 0.22, 1.0);
            if (aSize.z < 0.0) far *= 1.0 - smoothstep(mn, mn * 3.0, px);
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
      if (heat < 0.06) return;
      o.emit += dt * (14 + 46 * heat);
      const n = Math.min(12, Math.floor(o.emit));
      o.emit -= Math.floor(o.emit);
      const c = this._c;
      // Плазма у самого корпуса летит почти с ним и медленно отстаёт: сплошной дрожащий хвост в сотню-другую метров
      const near = Math.min(10, Math.ceil(dt * 160 * heat));
      for (let i = 0; i < near; i++) {
        const lag = Math.random();
        const v = this._b.copy(o.vel).multiplyScalar(1 - 0.02 - 0.07 * lag);
        v.x += rnd(-0.0012, 0.0012) * wide;
        v.y += rnd(-0.0012, 0.0012) * wide;
        v.z += rnd(-0.0012, 0.0012) * wide;
        this._heatColor(clamp01(heat * rnd(0.7, 1.2)), c);
        this._emit(o.pos, v, rnd(0.2, 0.55), 0.0032 * wide, 0.0012, c.r, c.g, c.b, 0.5 * heat * rnd(0.5, 1), 0, 1.5, left);
      }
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
        const steps = Math.min(120, Math.max(1, Math.ceil(simDt / CFG.stepSec)));
        const dt = simDt / steps;
        for (let s = 0; s < steps; s++) {
          const left = simDt - (s + 1) * dt;
          if (this.boosters.length) this._stepBoosters(dt, left);
          if (this.debris.length) this._stepDebris(dt, left);
        }
        for (const b of this.boosters) b.fresh = false;
        this._warheadGlow(simDt);
        for (const n of this.noses) {
          n.age += simDt;
          const k = clamp01(n.age / 3);
          n.group.position.z = -1.7 * k * k * (3 - 2 * k);
        }
        this.noses = this.noses.filter((n) => n.age < 3);
      }
      this._draw();
    }

    _stepBoosters(dt, left) {
      let dead = false;
      const from = new THREE.Vector3();
      const dv = new THREE.Vector3();
      for (const b of this.boosters) {
        if (b.fresh) continue;
        from.copy(b.pos);
        b.age += dt;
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

    // Вращение: в пустоте ось и скорость постоянны; ниже ~70 км напор воздуха раскручивает трубу в плоский штопор с биением
    _tumble(b, q, altKm, dt) {
      const k = clamp01(q / 1500) * clamp01((74 - altKm) / 9);
      if (k > 0) {
        const want = b.spin0 + (CFG.spinMaxRad - b.spin0) * Math.pow(k, 0.7);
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
      b.m.mesh.quaternion.premultiply(this._q.setFromAxisAngle(b.axis, b.spin * dt));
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
        this._trail(d, from, dt, d.glow, 1, left);
        if (d.age >= d.life || d.pos.y <= 0) d.dead = dead = true;
      }
      if (dead) this.debris = this.debris.filter((d) => !d.dead);
    }

    // Тонкое свечение на носу и короткий ионный хвост боевой части выше 30 км; ниже работает прежний плазменный след
    _warheadGlow(simDt) {
      for (const t of this.e.threats) {
        if (!t.alive || !t.stageSeparated || t.t < 0.5 || !t.currentPos) continue;
        const alt = t.currentPos.y / this.km;
        if (alt < 28 || alt > 70) continue;
        const k = clamp01((70 - alt) / 25) * clamp01((alt - 28) / 6) * clamp01((t.currentSpeedKmS - 0.8) / 1.5);
        if (k < 0.03) continue;
        t._rvEmit = (t._rvEmit || 0) + Math.min(simDt, 0.5) * 40;
        const n = Math.min(10, Math.floor(t._rvEmit));
        t._rvEmit -= Math.floor(t._rvEmit);
        const v = this._pathVel(t, t.currentPos, this._b);
        const span = Math.min(simDt, 0.5);
        for (let i = 0; i < n; i++) {
          const back = Math.random() * span;
          this._a.copy(t.currentPos).addScaledVector(v, -back);
          this._emit(this._a, { x: v.x * 0.55, y: v.y * 0.55, z: v.z * 0.55 }, 0.35, 0.0016, 0.0004, 1, 0.72, 0.5, 0.5 * k, 0, 1.6, back);
        }
      }
    }

    // ---------- Для камеры слежения ----------
    // Целая ступень или её главный обломок; null — ничего не осталось
    find(id) {
      const b = this.boosters.find((x) => x.id === id);
      if (b) return { stage: b, body: b, broken: false };
      const d = this.debris.find((x) => x.stage && x.stage.id === id);
      return d ? { stage: d.stage, body: d, broken: true } : null;
    }
    findByThreat(threatId) {
      const b = this.boosters.find((x) => x.threatId === threatId);
      if (b) return b.id;
      const d = this.debris.find((x) => x.stage && x.stage.threatId === threatId);
      return d ? d.stage.id : null;
    }
    list() {
      const out = this.boosters.map((b) => ({ stage: b, body: b, broken: false }));
      this.debris.forEach((d) => d.stage && out.push({ stage: d.stage, body: d, broken: true }));
      return out;
    }

    // ---------- Кадр ----------
    _draw() {
      const cam = this.e.camera;
      if (this.warm > 0) {
        this.warm--;
        this.points.visible = this.debrisMesh.visible = true;
        return;
      }
      for (const b of this.boosters) {
        const mesh = b.m.mesh;
        mesh.position.copy(b.pos);
        mesh.visible = cam.position.distanceTo(b.pos) < 0.5;
        if (!mesh.visible) continue;
        const plume = Math.max(0, 1 - b.age / CFG.plumeFadeSec);
        if (b.m.plumeGroup) b.m.plumeGroup.visible = plume > 0.01;
        b.m.plume.forEach((p) => (p.mat.opacity = p.op * plume));
        this._heatColor(b.heat, this._c).multiplyScalar(clamp01(b.heat * 1.6));
        b.m.hot.forEach((h) => h.mat.emissive && h.mat.emissive.copy(this._c));
      }
      const dm = this.debrisMesh;
      this.debris.forEach((d, i) => {
        this._q.setFromAxisAngle(d.axis, d.ang);
        this._m.compose(d.pos, this._q, this._s.setScalar(d.size * Math.max(0.05, d.glow)));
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
      this.debris = [];
      this.noses = [];
      this._resetParticles();
      this.debrisMesh.count = 0;
      this.debrisMesh.visible = false;
    }
  }

  window.SpentStageManager = SpentStageManager;
})();
