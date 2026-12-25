// Процедурный звук атмосферного перехвата (Web Audio, без файлов) с задержкой по скорости звука.
// Фронты живут в пуле и растут строго от simDt; буферы шума создаются один раз; в кадре без аллокаций.
(function () {
  'use strict';

  const CFG = {
    speedOfSoundEnabled: true,
    lagMap: null, // (настоящая задержка, с) → задержка в кадре; включает только Power 5 на время трейлера
    vacuumSilence: true,
    minAltCutoffKm: 85,      // выше — тишина (воздуха нет)
    cutoffFadeKm: 15,        // плавный уход в ноль под границей
    scaleHeightKm: 7.8,      // плотность воздуха ≈ exp(−h / H)
    refKm: 1.4,              // громкость 1 / (1 + d / refKm)
    airCutRefKm: 0.55,
    airCutPow: 1.35,
    groundTempK: 295,
    voiceLimit: 16, gameVoiceLimit: 32, // в игре — залпы по сотне целей
    poolSize: 384,           // фронты в пути (задержка звука)
    farCooldownSec: 0.025, nearKm: 3, // на ускорении прореживаются только дальние перехваты
    cameraJumpKm: 8,         // только настоящая склейка гасит прошедший фронт, не облёт камерой
    warpCooldownFrom: 6,
    warpCooldownSec: 0.1,
    jitter: 0.11,            // ±11 % к высоте тона, фильтрам и задержкам
    masterGain: 1.5,
    // Готовые записи перехвата (сняты с 0,8 км): single — один хлопок, double — «ба-бум» из того же набора.
    // Если файл не загрузился, играет процедурный хлопок.
    sampleMode: 'auto', // 'auto' (double с вероятностью doubleChance) | 'single' | 'double'
    sampleRefDistKm: 0.8,
    // Громкость записей: sampleBoost — разгон в мягкий ограничитель (пики не клипуют); sampleDensPow — насколько
    // разрежённость воздуха приглушает запись (1 — как в физике, меньше — мягче)
    sampleBoost: 2.0, sampleOut: 0.78, sampleDensPow: 0.3,
    samples: {
      'iron-dome':    { single: './audio/iron_dome_single.wav',    double: './audio/iron_dome_double.wav',    doubleChance: 0.72, refGainKm: 2.2, baseGain: 1.15, boost: 4.5, maxAudibleDistKm: 35 },
      'davids-sling': { single: './audio/davids_sling_single.wav', double: './audio/davids_sling_double.wav', doubleChance: 0.65, refGainKm: 2.1, baseGain: 1.30, maxAudibleDistKm: 26 },
      'arrow-2':      { single: './audio/arrow2_single.wav',       double: './audio/arrow2_double.wav',       doubleChance: 0.60, refGainKm: 9.0, baseGain: 1.25, maxAudibleDistKm: 95 },
      'arrow-3':      null // всегда тишина: вакуум
    },
    // Кино-звук удара в вакууме (только замедленная съёмка): удар «через корпус», а не взрывная волна
    cinematicSpace: {
      belowDensity: 0.05,   // где воздушный звук практически не слышен
      airFullKm: 50, airNoneKm: 150, // «остаток воздуха»: 93 км → 0,57, 358 км → 0
      gain: 0.48,
      lowpassHz: [2600, 4200],            // с: вакуум → 93 км
      impactSec: 0.6, impactHz: [900, 130], impactGain: 1.0,   // глухой удар (коричневый шум)
      knockHz: 215, knockSec: 0.19, knockGain: 1.9,            // «стук», слышный на динамике телефона
      subHz: 72, subEndHz: 29, subSec: [1.6, 2.1], subGain: 0.55,
      hullHz: [118, 187, 293, 431], hullQ: 24, hullSec: [2.6, 1.3], hullGain: 7, // отклик корпуса
      reverbSec: 2.8, reverbGain: 1.6, reverbLowpassHz: 1400,
      airTailSec: 2.4, airTailHz: [900, 180], airTailGain: 0.9  // только там, где остался воздух
    },
    // Сухой воздушный подрыв «ПАХ!»: импульс Фридландера + треск разрыва + короткий пинок, потом раскат по небу
    pop: {
      pulseTpSec: 0.0065, pulseRiseSec: 0.00042, drive: 3.0, crackSec: 0.26, crackNearKm: 1.1,
      doubleDelaySec: [0.032, 0.062], doubleLevel: [0.45, 0.62], tailDelaySec: 0.11, flutterDepth: 0.38,
      irSec: 2.6, reverbLowpassHz: 1200, reverbGain: 0.42, sendBase: 0.28, sendPerKm: 0.14, sendMax: 0.85
    },
    // level — громкость; thump [Гц начало, Гц конец, с, уровень]; tail [Гц старт, с]; doubleChance — шанс «па-пах»
    classes: {
      'iron-dome':    { level: 1.0,  rate: 1.02, crackHz: 2350, thump: [280, 90, 0.14, 0.95],  tail: [1250, 1.75], doubleChance: 0.6 },
      'davids-sling': { level: 1.1,  rate: 0.84, crackHz: 1800, thump: [240, 76, 0.19, 1.1],   tail: [1100, 2.1],  doubleChance: 0.3 },
      'arrow-2':      { level: 1.17, rate: 0.68, crackHz: 1450, thump: [210, 62, 0.24, 1.25],  tail: [950, 2.4],   doubleChance: 0 }
    }
  };

  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const airCutoffHz = (d) => clamp(14000 / (1 + Math.pow(d / CFG.airCutRefKm, CFG.airCutPow)), 120, 14000);

  // Температура по ISA → скорость звука, км/с
  function soundKmS(h) {
    const T0 = CFG.groundTempK;
    let T;
    if (h < 11) T = T0 - 6.5 * Math.max(0, h);
    else if (h < 20) T = 216.65;
    else if (h < 32) T = 216.65 + (h - 20);
    else if (h < 47) T = 228.65 + 2.8 * (h - 32);
    else if (h < 51) T = 270.65;
    else T = Math.max(190, 270.65 - 2.4 * (h - 51));
    return (20.05 * Math.sqrt(T)) / 1000;
  }
  function meanSoundKmS(h0, h1) {
    let s = 0;
    for (let i = 0; i < 5; i++) s += soundKmS(h0 + ((h1 - h0) * (i + 0.5)) / 5);
    return s / 5;
  }
  // Ослабление по плотности воздуха между высотами источника и камеры
  function densityGain(srcKm, camKm) {
    let g = Math.exp(-Math.max(0, (srcKm + camKm) / 2) / CFG.scaleHeightKm);
    if (CFG.vacuumSilence) {
      const v = clamp((Math.max(srcKm, camKm) - (CFG.minAltCutoffKm - CFG.cutoffFadeKm)) / CFG.cutoffFadeKm, 0, 1);
      g *= 1 - v * v * (3 - 2 * v);
    }
    return g;
  }

  class InterceptAudio {
    constructor(ctx, destination = ctx.destination) {
      this.ctx = ctx;
      this.onStatus = null;
      this.lastStatus = '';
      this.lastRealTrigger = -1;
      this.voices = [];
      this.pool = [];
      for (let i = 0; i < CFG.poolSize; i++) this.pool.push({ on: false, x: 0, y: 0, z: 0, altKm: 0, cls: 'iron-dome', intensity: 1, radiusKm: 0, ageSimSec: 0, prevDist: -1 });
      this.pink = this._noise(6.5, true);
      this.brown = this._brown(2.5);
      this.room = this._impulse(CFG.cinematicSpace.reverbSec);
      this.popPulse = this._popPulse(CFG.pop.pulseTpSec, 0.11);
      this.crackBuf = this._crack(CFG.pop.crackSec);
      this.flutter = this._flutter(3.5);
      this.skyIR = this._outdoorIR(CFG.pop.irSec);
      this.drive = new Float32Array(2048);
      for (let i = 0; i < 2048; i++) this.drive[i] = Math.tanh(((i * 2) / 2048 - 1) * 2.6) / Math.tanh(2.6);
      const drv = CFG.pop.drive, norm = Math.max(Math.abs(Math.tanh(drv + 0.14)), Math.abs(Math.tanh(-drv + 0.14)));
      this.popCurve = new Float32Array(2048);
      for (let i = 0; i < 2048; i++) { const x = (i * 2) / 2048 - 1; this.popCurve[i] = Math.tanh(x * drv + 0.14 * x * x) / norm; }
      this.bus = ctx.createGain(); // пауза гасит всё, вместе с хвостами
      this.bus.connect(destination);
      this.paused = false;
      this.comp = ctx.createDynamicsCompressor();
      this.comp.threshold.value = -12;
      this.comp.knee.value = 16;
      this.comp.ratio.value = 6;
      this.comp.attack.value = 0.002;
      this.comp.release.value = 0.16;
      this.comp.connect(this.bus);
      // записи: мягкий ограничитель — громко, но выше sampleOut сигнал не выходит
      const curve = new Float32Array(2048);
      for (let i = 0; i < 2048; i++) curve[i] = Math.tanh(((i * 2) / 2047 - 1) * 2);
      this.sampleIn = ctx.createWaveShaper();
      this.sampleIn.curve = curve;
      this.sampleIn.oversample = '2x';
      const sampleOut = ctx.createGain();
      sampleOut.gain.value = CFG.sampleOut;
      this.sampleIn.connect(sampleOut).connect(this.bus);
      this.samples = {};
      this.ready = this._loadSamples();
      this.skyLP = ctx.createBiquadFilter();
      this.skyLP.type = 'lowpass';
      this.skyLP.frequency.value = CFG.pop.reverbLowpassHz;
      this.skyGain = ctx.createGain();
      this.skyGain.gain.value = CFG.pop.reverbGain;
      this.skyLP.connect(this.skyGain).connect(this.comp);
      this._newSky();
    }

    // общее «небо»: один ConvolverNode на движок (пересоздаётся только при очистке, чтобы оборвать хвост)
    _newSky() {
      if (this.sky) this.sky.disconnect();
      this.sky = this.ctx.createConvolver();
      this.sky.buffer = this.skyIR;
      this.sky.connect(this.skyLP);
    }

    _normalize(d, peak) {
      let m = 1e-6;
      for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i]));
      for (let i = 0; i < d.length; i++) d[i] *= peak / m;
    }

    _popPulse(tp, sec) {
      const sr = this.ctx.sampleRate, buf = this.ctx.createBuffer(1, Math.floor(sr * sec), sr), d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) {
        const t = i / sr, tau = t / tp;
        d[i] = Math.min(1, t / CFG.pop.pulseRiseSec) * (1 - tau * 0.85) * Math.exp(-tau * 1.12);
      }
      this._normalize(d, 0.95);
      return buf;
    }

    // сухой треск разрыва воздуха: асимметричные микро-пики с быстрым спадом
    _crack(sec) {
      const sr = this.ctx.sampleRate, buf = this.ctx.createBuffer(1, Math.floor(sr * sec), sr), d = buf.getChannelData(0);
      const decay = Math.exp(-1 / (sr * 0.00075)), rateK = 48000 / sr;
      let spike = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / sr;
        if (Math.random() < (t < 0.03 ? 0.14 : 0.035) * rateK) spike += (Math.random() < 0.72 ? 1 : -0.65) * (0.35 + Math.random() * 0.9);
        spike *= decay;
        const env = Math.exp(-t / 0.028) + 0.25 * Math.exp(-t / 0.09);
        d[i] = Math.tanh((spike + (Math.random() * 2 - 1) * 0.35) * 1.6) * env;
      }
      this._normalize(d, 0.92);
      return buf;
    }

    _flutter(sec) {
      const sr = this.ctx.sampleRate, buf = this.ctx.createBuffer(1, Math.floor(sr * sec), sr), d = buf.getChannelData(0);
      let a = 0, b = 0, mean = 0;
      for (let i = 0; i < d.length; i++) {
        a = a * 0.994 + (Math.random() * 2 - 1) * 0.006;
        b = b * 0.988 + a * 0.012;
        d[i] = b; mean += b;
      }
      mean /= d.length;
      for (let i = 0; i < d.length; i++) d[i] -= mean;
      this._normalize(d, 0.8);
      return buf;
    }

    // открытое небо и далёкая застройка: диффузный хвост, темнеющий со временем
    _outdoorIR(sec) {
      const sr = this.ctx.sampleRate, len = Math.floor(sr * sec), buf = this.ctx.createBuffer(2, len, sr);
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        let lp = 0;
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const early = t > 0.045 && t < 0.32 && Math.random() < 0.0035 ? (Math.random() * 2 - 1) * 1.8 * Math.exp(-t * 3) : 0;
          const diffuse = (Math.random() * 2 - 1) * Math.exp(-t * 2.15) * Math.min(1, t / 0.035);
          lp += (0.06 + 0.55 * Math.exp(-t * 1.8)) * (diffuse + early - lp);
          d[i] = lp;
        }
        this._normalize(d, 0.8);
      }
      return buf;
    }

    _noise(sec, pink) {
      const len = Math.floor(this.ctx.sampleRate * sec);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        if (!pink) d[i] = w;
        else {
          b0 = 0.997 * b0 + w * 0.029;
          b1 = 0.985 * b1 + w * 0.032;
          b2 = 0.95 * b2 + w * 0.048;
          d[i] = clamp((b0 + b1 + b2 + w * 0.18) * 2.2, -1, 1);
        }
      }
      return buf;
    }

    _brown(sec) {
      const len = Math.floor(this.ctx.sampleRate * sec);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      let v = 0;
      for (let i = 0; i < len; i++) {
        v = (v + 0.02 * (Math.random() * 2 - 1)) / 1.02;
        d[i] = clamp(v * 3.5, -1, 1);
      }
      return buf;
    }

    // Отклик «отсека»: затухающий стереошум, со временем всё глуше
    _impulse(sec) {
      const sr = this.ctx.sampleRate, len = Math.floor(sr * sec);
      const buf = this.ctx.createBuffer(2, len, sr);
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        let y = 0;
        for (let i = 0; i < len; i++) {
          const x = i / len;
          y += (0.5 * (1 - x) + 0.04) * ((Math.random() * 2 - 1) - y);
          d[i] = y * Math.exp(-5.2 * x) * Math.min(1, i / (sr * 0.012));
        }
      }
      return buf;
    }

    // Один раз при создании движка; ошибка загрузки не мешает игре
    _loadSamples() {
      const jobs = [];
      if (typeof fetch !== 'function') return Promise.resolve();
      for (const cls of Object.keys(CFG.samples)) {
        const S = CFG.samples[cls];
        if (!S) continue;
        this.samples[cls] = { single: null, double: null };
        for (const kind of ['single', 'double']) {
          jobs.push(fetch(S[kind])
            .then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
            .then((ab) => new Promise((res, rej) => this.ctx.decodeAudioData(ab, res, rej)))
            .then((buf) => { this.samples[cls][kind] = buf; })
            .catch((err) => console.warn('Звук перехвата не загружен: ' + S[kind], err)));
        }
      }
      return Promise.all(jobs);
    }

    _playSample(buf, S, distKm, pan, gainMul, rate) {
      const ctx = this.ctx, now = ctx.currentTime + 0.005, ref = CFG.sampleRefDistKm;
      if (distKm >= S.maxAudibleDistKm) return;
      const edge = clamp((S.maxAudibleDistKm - distKm) / (S.maxAudibleDistKm * 0.15), 0, 1);
      // громкость и фильтр — относительно дистанции записи: на 0,8 км файл звучит как есть
      const g = (S.boost || CFG.sampleBoost) * Math.min(1.4, S.baseGain * (1 + ref / S.refGainKm) / (1 + distKm / S.refGainKm)) * edge * Math.pow(gainMul, CFG.sampleDensPow);
      let w = 0;
      for (let i = 0; i < this.voices.length; i++) {
        const q = this.voices[i];
        if (q.end < now) this._drop(q); else this.voices[w++] = q;
      }
      this.voices.length = w;
      // все заняты: уступает самый тихий сейчас (громкость × остаток записи), а не самый первый
      if (w >= (this.game ? CFG.gameVoiceLimit : CFG.voiceLimit)) {
        let low = Infinity, q = -1;
        for (let i = 0; i < w; i++) {
          const v = this.voices[i], left = v.amp ? v.amp * Math.min(1, (v.end - now) / v.len) : 0;
          if (left < low) { low = left; q = i; }
        }
        if (low > g) return;
        this._drop(this.voices[q], true);
        this.voices[q] = this.voices[w - 1];
        this.voices.length = w - 1;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rate * (1 + (Math.random() - 0.5) * 0.06);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 0.5;
      lp.frequency.value = Math.min(20000, 20000 * airCutoffHz(Math.max(ref, distKm)) / airCutoffHz(ref));
      const gain = ctx.createGain();
      gain.gain.value = g;
      const panner = ctx.createStereoPanner();
      panner.pan.value = clamp(pan, -1, 1);
      src.connect(lp).connect(gain).connect(panner).connect(this.sampleIn);
      src.start(now);
      const len = buf.duration / src.playbackRate.value + 0.1;
      this.voices.push({ sources: [src], nodes: [lp, gain, panner], out: gain, end: now + len, len, amp: g });
    }

    // Взрыв в мировой точке (позиция в единицах сцены, 1 ед. = 1 / kmToUnits км)
    emit(x, y, z, altKm, cls, intensity) {
      let e = null;
      for (let i = 0; i < this.pool.length; i++) if (!this.pool[i].on) { e = this.pool[i]; break; }
      if (!e) { // пул занят — уступает самый дальний от камеры фронт; новый, ещё более дальний, не берётся
        const c = this.camPos;
        let far = -1;
        for (let i = 0; i < this.pool.length; i++) {
          const q = this.pool[i], d = c ? (q.x - c.x) ** 2 + (q.y - c.y) ** 2 + (q.z - c.z) ** 2 : q.ageSimSec;
          if (d > far) { far = d; e = q; }
        }
        if (c && (x - c.x) ** 2 + (y - c.y) ** 2 + (z - c.z) ** 2 > far) return;
      }
      e.on = true; e.x = x; e.y = y; e.z = z; e.altKm = altKm;
      e.cls = cls === 'arrow-3' || CFG.classes[cls] ? cls : 'iron-dome';
      e.intensity = intensity || 1;
      e.radiusKm = 0; e.ageSimSec = 0; e.prevDist = -1;
    }

    // camera — THREE.PerspectiveCamera; scale — действующий темп симуляции
    // instant — замедленная съёмка (кинокадр или темп ниже 1×): хлопок сразу в момент удара, без задержки
    update(simDt, camera, kmToUnits, scale, instant = false) {
      if (this.paused !== !(simDt > 0)) {
        this.paused = !(simDt > 0);
        this.bus.gain.setTargetAtTime(this.paused ? 0 : 1, this.ctx.currentTime, 0.015);
      }
      const c = camera.position, m = camera.matrixWorld.elements;
      this.camPos = c;
      const camKm = Math.max(0, c.y / kmToUnits);
      for (let i = 0; i < this.pool.length; i++) {
        const e = this.pool[i];
        if (!e.on) continue;
        const dx = e.x - c.x, dy = e.y - c.y, dz = e.z - c.z;
        const du = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const dist = du / kmToUnits;
        const jumped = e.prevDist >= 0 && Math.abs(dist - e.prevDist) > CFG.cameraJumpKm;
        const first = e.prevDist < 0;
        e.prevDist = dist;
        if (simDt > 0) {
          e.ageSimSec += simDt;
          e.radiusKm += meanSoundKmS(e.altKm, camKm) * simDt;
        }
        if (first) e.instant = instant || (scale > 0 && scale < 0.99);
        const delayed = CFG.speedOfSoundEnabled && !e.instant;
        if (delayed) {
          if (jumped && e.radiusKm - dist > CFG.cameraJumpKm) { e.on = false; continue; }
          const early = CFG.lagMap && e.ageSimSec >= CFG.lagMap(dist / meanSoundKmS(e.altKm, camKm));
          if (e.radiusKm < dist && !early) {
            if (e.ageSimSec > 600) e.on = false;
            continue;
          }
        }
        e.on = false;
        const pan = du > 1e-9 ? (dx * m[0] + dy * m[1] + dz * m[2]) / du : 0;
        this._arrive(e, dist, camKm, pan, scale, delayed);
      }
    }

    _arrive(e, dist, camKm, pan, scale, delayed) {
      const now = this.ctx.currentTime;
      const dens = densityGain(e.altKm, camKm);
      const c = meanSoundKmS(e.altKm, camKm);
      const delay = delayed ? e.ageSimSec : 0;
      if (e.cls === 'arrow-3') { this._status(`${Math.round(e.altKm)} км высоты · вакуум · тишина`); return; }
      if (dens < CFG.cinematicSpace.belowDensity && e.instant) {
        this._status(`замедление · ${Math.round(e.altKm)} км высоты · глухой толчок`);
        this.playSpace(e.altKm, pan, e.intensity);
        return;
      }
      this._status(`${dist.toFixed(dist < 1 ? 2 : 1)} км · задержка ${delay.toFixed(1)} с · ${Math.round(c * 1000)} м/с${dens < 0.01 ? ' · почти неслышно' : ''}`);
      if (dens < 0.004) return;
      const cool = !this.game ? CFG.warpCooldownSec : dist > CFG.nearKm ? CFG.farCooldownSec : 0;
      if (scale > CFG.warpCooldownFrom && now - this.lastRealTrigger < cool) return;
      this.lastRealTrigger = now;
      if (this.onArrive) this.onArrive(dist);
      const rate = !CFG.lagMap && scale >= 0.1 && scale <= 0.5 ? 0.78 + 0.22 * ((scale - 0.1) / 0.4) : 1;
      this.play(dist, e.cls, pan, dens * e.intensity, rate);
    }

    _status(s) {
      this.lastStatus = s;
      if (this.onStatus) this.onStatus(s);
    }

    play(distKm, cls, pan = 0, gainMul = 1, rate = 1, double = null) {
      if (cls === 'arrow-3') return;
      const S = CFG.samples[cls] || CFG.samples['iron-dome'];
      const set = this.samples[CFG.samples[cls] ? cls : 'iron-dome'];
      const two = double !== null ? double : CFG.sampleMode === 'auto' ? Math.random() < S.doubleChance : CFG.sampleMode === 'double';
      const buf = set && (two ? set.double : set.single);
      if (buf) { this._playSample(buf, S, distKm, pan, gainMul, rate); return; }
      const ctx = this.ctx, P = CFG.pop;
      const k = CFG.classes[cls] || CFG.classes['iron-dome'];
      const now = ctx.currentTime + 0.005;
      const J = CFG.jitter;
      const rnd = (a, b) => a + Math.random() * (b - a);
      const jit = () => rnd(1 - J, 1 + J);
      while (this.voices.length && this.voices[0].end < now) this._drop(this.voices.shift());
      while (this.voices.length >= CFG.voiceLimit) this._drop(this.voices.shift());
      const v = { nodes: [], sources: [], end: 0 };
      const node = (n) => { v.nodes.push(n); return n; };
      const gain = (val) => { const g = node(ctx.createGain()); g.gain.value = val; return g; };
      const filter = (type, f, q) => { const n = node(ctx.createBiquadFilter()); n.type = type; n.frequency.value = f; if (q) n.Q.value = q; return n; };
      const source = (buffer, r) => { const s = ctx.createBufferSource(); s.buffer = buffer; s.playbackRate.value = r; v.sources.push(s); return s; };

      const master = gain((CFG.masterGain * k.level * gainMul) / (1 + distKm / CFG.refKm));
      const airLP = filter('lowpass', airCutoffHz(distKm), 0.6);
      const panner = node(ctx.createStereoPanner());
      panner.pan.value = clamp(pan, -1, 1);
      master.connect(airLP).connect(panner).connect(this.comp);
      airLP.connect(gain(Math.min(P.sendMax, P.sendBase + distKm * P.sendPerKm))).connect(this.sky);

      const snap = (at, strength) => {
        const pulse = source(this.popPulse, k.rate * rnd(0.92, 1.08) * rate);
        const drive = node(ctx.createWaveShaper());
        drive.curve = this.popCurve;
        pulse.connect(drive).connect(gain(1.35 * strength)).connect(master);
        pulse.start(at);
        // щелчок разрыва: хлёсткий вблизи, быстро гаснет с расстоянием
        const near = Math.max(0.08, 1 / (1 + Math.pow(distKm / P.crackNearKm, 1.2)));
        const crack = source(this.crackBuf, k.rate * rnd(0.92, 1.12) * rate);
        crack.connect(filter('bandpass', k.crackHz * jit(), 0.72)).connect(gain(1.7 * strength * near)).connect(master);
        crack.start(at);
        const [f0, f1, sec, lvl] = k.thump;
        const thump = source(this.pink, rnd(0.85, 1.1) * rate);
        const lp = filter('lowpass', f0, 1.15);
        lp.frequency.setValueAtTime(f0, at);
        lp.frequency.exponentialRampToValueAtTime(f1, at + sec);
        const g = gain(0);
        g.gain.setValueAtTime(0.001, at);
        g.gain.linearRampToValueAtTime(lvl * strength, at + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, at + sec);
        thump.connect(lp).connect(g).connect(master);
        thump.start(at, Math.random() * 1.5, sec + 0.1);
      };
      snap(now, 1);
      const second = double === null ? Math.random() < k.doubleChance : double;
      if (second) snap(now + rnd(P.doubleDelaySec[0], P.doubleDelaySec[1]), rnd(P.doubleLevel[0], P.doubleLevel[1]));

      // раскат: после сухой атаки, с медленной неровностью
      const dur = Math.min(4.2, k.tail[1] + distKm * 0.28);
      const tail = source(this.pink, k.rate * rnd(0.85, 1.05) * rate);
      tail.loop = true;
      const tlp = filter('lowpass', k.tail[0], 0.6);
      tlp.frequency.setValueAtTime(k.tail[0] * jit(), now + 0.04);
      tlp.frequency.exponentialRampToValueAtTime(140, now + dur);
      const flut = gain(1);
      const flutSrc = source(this.flutter, 1);
      flutSrc.loop = true;
      flutSrc.connect(gain(P.flutterDepth)).connect(flut.gain);
      const tg = gain(0);
      tg.gain.setValueAtTime(0.0001, now);
      tg.gain.linearRampToValueAtTime(0.09, now + 0.025);
      tg.gain.linearRampToValueAtTime(0.26, now + P.tailDelaySec);
      tg.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      tail.connect(tlp).connect(flut).connect(tg).connect(master);
      for (const s of [tail, flutSrc]) { s.start(now, Math.random() * 1.5); s.stop(now + dur + 0.05); }

      v.end = now + dur + 0.2;
      this.voices.push(v);
    }

    // Удар в вакууме «для кадра»: стук и глухой удар, просадка низа, гул корпуса и мягкий хвост (без звука осколков)
    playSpace(altKm, pan = 0, gainMul = 1) {
      const ctx = this.ctx, C = CFG.cinematicSpace;
      const now = ctx.currentTime + 0.005;
      const air = clamp((C.airNoneKm - altKm) / (C.airNoneKm - C.airFullKm), 0, 1);
      const mix = (a) => a[0] + (a[1] - a[0]) * air;
      const rnd = (a, b) => a + Math.random() * (b - a);
      const jit = () => rnd(1 - CFG.jitter, 1 + CFG.jitter);
      while (this.voices.length >= CFG.voiceLimit) this._drop(this.voices.shift());
      const v = { nodes: [], sources: [], end: 0 };
      const node = (n) => { v.nodes.push(n); return n; };
      const gain = (val) => { const g = node(ctx.createGain()); g.gain.value = val; return g; };
      const filter = (type, f, q) => { const n = node(ctx.createBiquadFilter()); n.type = type; n.frequency.value = f; if (q) n.Q.value = q; return n; };
      const env = (peak, attack, sec, at = now) => {
        const g = gain(0);
        g.gain.setValueAtTime(0.0001, at);
        g.gain.linearRampToValueAtTime(peak, at + attack);
        g.gain.exponentialRampToValueAtTime(0.0001, at + sec);
        return g;
      };
      const play = (buffer, at, dur) => {
        const s = ctx.createBufferSource();
        s.buffer = buffer;
        v.sources.push(s);
        s.start(at, Math.random() * Math.max(0, buffer.duration - dur), dur);
        return s;
      };

      const master = gain(C.gain * gainMul);
      const lp = filter('lowpass', mix(C.lowpassHz), 0.4);
      const panner = node(ctx.createStereoPanner());
      panner.pan.value = clamp(pan, -1, 1) * 0.6;
      master.connect(lp).connect(panner).connect(this.comp);
      const room = node(ctx.createConvolver());
      room.buffer = this.room;
      const send = gain(1);
      send.connect(room).connect(filter('lowpass', C.reverbLowpassHz, 0.5)).connect(gain(C.reverbGain)).connect(master);
      const out = (g, wet) => { g.connect(master); if (wet) g.connect(send); };

      // удар: коричневый шум с быстро закрывающимся фильтром и мягким перегрузом
      const hitLP = filter('lowpass', C.impactHz[0], 0.7);
      hitLP.frequency.setValueAtTime(C.impactHz[0] * jit(), now);
      hitLP.frequency.exponentialRampToValueAtTime(C.impactHz[1], now + C.impactSec);
      const drive = node(ctx.createWaveShaper());
      drive.curve = this.drive;
      const hit = env(C.impactGain, 0.004, C.impactSec);
      play(this.brown, now, C.impactSec + 0.05).connect(hitLP).connect(drive).connect(hit);
      out(hit, true);

      const knock = env(C.knockGain, 0.002, C.knockSec);
      play(this.pink, now, C.knockSec + 0.05).connect(filter('bandpass', C.knockHz * jit(), 1.1)).connect(knock);
      out(knock, true);

      // низ: синус с перегрузом (обертоны слышны даже там, где 30 Гц динамик не берёт)
      const sec = mix(C.subSec);
      const osc = ctx.createOscillator();
      v.sources.push(osc);
      osc.frequency.setValueAtTime(C.subHz * jit(), now);
      osc.frequency.exponentialRampToValueAtTime(C.subEndHz, now + 0.75);
      const od = node(ctx.createWaveShaper());
      od.curve = this.drive;
      const og = env(C.subGain, 0.012, sec);
      osc.connect(od).connect(og);
      out(og, false);
      osc.start(now);
      osc.stop(now + sec + 0.05);

      // гул корпуса: узкие полосы шума (не чистые тоны), верхние гаснут раньше
      C.hullHz.forEach((f, i) => {
        const d = C.hullSec[0] + (C.hullSec[1] - C.hullSec[0]) * (i / (C.hullHz.length - 1));
        const g = env(C.hullGain / (1 + i * 0.45), 0.02, d);
        play(this.pink, now, d + 0.05).connect(filter('bandpass', f * jit(), C.hullQ)).connect(g);
        out(g, true);
      });

      if (air > 0.02) { // разрежённый воздух (93 км): короткий шелестящий хвост
        const tlp = filter('lowpass', C.airTailHz[0], 0.5);
        tlp.frequency.setValueAtTime(C.airTailHz[0], now);
        tlp.frequency.exponentialRampToValueAtTime(C.airTailHz[1], now + C.airTailSec);
        const tg = env(C.airTailGain * air, 0.09, C.airTailSec);
        play(this.pink, now, C.airTailSec + 0.05).connect(tlp).connect(tg);
        out(tg, true);
      }
      v.end = now + Math.max(sec, C.hullSec[0], C.airTailSec) + C.reverbSec;
      this.voices.push(v);
    }

    // fade — мягкое глушение за ~30 мс (очистка, вытеснение голоса) без щелчка
    _drop(v, fade = false) {
      if (fade && v.out && v.sources.length) {
        const now = this.ctx.currentTime;
        v.out.gain.setTargetAtTime(0, now, 0.008);
        const last = v.sources[v.sources.length - 1];
        last.onended = () => { for (const s of v.sources) s.disconnect(); for (const n of v.nodes) n.disconnect(); };
        for (const s of v.sources) { try { s.stop(now + 0.04); } catch (_) {} }
        return;
      }
      for (const s of v.sources) { try { s.stop(); } catch (_) {} s.disconnect(); }
      for (const n of v.nodes) n.disconnect();
    }

    clear() {
      for (let i = 0; i < this.pool.length; i++) this.pool[i].on = false;
      while (this.voices.length) this._drop(this.voices.pop(), true);
      this.lastRealTrigger = -1;
      this._newSky();
      this._status('');
    }
  }

  window.INTERCEPT_AUDIO_CONFIG = CFG;
  window.InterceptAudio = InterceptAudio;
  window.interceptAudioMath = { airCutoffHz, meanSoundKmS, densityGain };
})();
