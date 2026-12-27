// Процедурный звук ракетных шлейфов (Web Audio, без файлов).
// Запаздывание: у каждой ракеты кольцевая история точек излучения; камера слышит ту точку, чей звук как раз дошёл.
// Все буферы, узлы и массивы создаются один раз; в кадре только AudioParam и числа.
(function () {
  'use strict';

  const CFG = {
    cinematicInstantAudio: true,   // замедленная съёмка и «Power»: звук почти сразу (0–0.18 с)
    cinematicMaxLagSec: 0.18,
    cinematicLagK: 0.05,
    historySize: 220,              // точек на ракету; кончилось место — прореживаем вдвое и удваиваем шаг
    historyStepSec: 0.06,
    trackSlots: 384,          // по одной на каждую ракету в небе: при нехватке история звука стиралась и ракета немела
    voices: 16, filmVoices: 12,
    hearEverySec: 0.066,      // в большом залпе дальние ракеты пересчитываются 15 раз в секунду, ближние и под камерой — каждый кадр
    stealRatio: 1.3,          // во столько раз ждущая ракета должна быть громче, чтобы забрать канал
    maxDistKm: 40,
    distK: 0.85,                   // громкость 1 / (1 + d·distK)
    masterGain: 0.5,
    turbDepth: 0.34,
    boomGain: 1.1,
    // Мостик после пуска: двигатель той же ракеты идёт ещё и в громкую шину, подхватывает уровень пуска и плавно затихает.
    // gain — сила по классам, riseSec — нарастание, holdSec — ровный участок, tauSec — спад (дальше только физика)
    bridge: { riseSec: 0.9, holdSec: 3.5, tauSec: 6, gain: { 'arrow-2': 1.0, 'arrow-3': 1.0 } },
    loudDrive: 1.6, loudGain: 0.52, // шина пуска баллистики и «Хецев»: разгон в мягкий ограничитель
    launchVoices: 16, filmLaunchVoices: 10,
    // Камера следит за ракетой (или ближе nearKm к баллистике, «Хецу», «Праще»): мотор слышен сразу, без задержки и Доплера, и в космосе тоже.
    // В разрежённом воздухе остаётся глухой низкий рокот «через корпус» (hullHz), без треска, шипения и свиста.
    nearKm: 5, followMaxKm: 2, nearFadeKm: 1.5, // РСЗО и «Тамир» без слежения — только по физике задержки
    nearAirFloor: 0.45, hullHz: 320,
    // Слежение: до followFullKm от ракеты мотор слышен в полную силу, дальше плавно стихает и с followMuteKm — тишина
    followFullKm: 8, followMuteKm: 40,
    ignitionGain: 0.9,
    echo: [[0.19, 980, 0.15, -0.45], [0.41, 640, 0.105, 0.5], [0.74, 420, 0.07, -0.25]], // с, Гц, доля, панорама
    echoMaxAltKm: 3,
    // Профили шлейфа по классам. gain — общая громкость, maxDist — дальше не слышно (км).
    // 'iron-dome' заморожен по просьбе пользователя: не менять.
    classes: {
      'iron-dome':      { gain: 1.0,  maxDist: 40, crackle: 1.0,  crackHz: 2300, roar: 0.6,  roarHz: 470, roarQ: 1.05, sub: 0.45, subHz: 190, sizzle: 0.6,  sizzleHz: 1600, whistle: 0,    whistleHz: 1500, whistleQ: 3,   wob: 0,   rate: 1.08, turb: 0.34, echo: 1 },
      // РСЗО снова звучит как до разведения по классам: эта ракета и «Тамир» вместе и есть звук сцены «Купола»
      'rocket':         { gain: 1.0,  maxDist: 40, crackle: 0.9,  crackHz: 1900, roar: 0.62, roarHz: 390, roarQ: 1.0,  sub: 0.55, subHz: 185, sizzle: 0.45, sizzleHz: 1600, whistle: 0,    whistleHz: 1500, whistleQ: 3,   wob: 0,   rate: 0.98, turb: 0.34, echo: 1 },
      // Стартовые ускорители БПЛА и крылатой ракеты: небольшой резкий и большой низкий твердотопливный двигатель
      'uav-rato':       { gain: 2.1, maxDist: 40, crackle: 0.85, crackHz: 1750, roar: 0.8,  roarHz: 430, roarQ: 0.9,  sub: 0.6,  subHz: 180, sizzle: 0.55, sizzleHz: 1700, whistle: 0,    whistleHz: 1500, whistleQ: 3,   wob: 0,   rate: 1.0,  turb: 0.4,  echo: 1 },
      'cruise-rato':    { gain: 1.75, maxDist: 60, crackle: 0.6,  crackHz: 1150, roar: 1.0,  roarHz: 290, roarQ: 0.8,  sub: 1.0,  subHz: 160, sizzle: 0.34, sizzleHz: 1600, whistle: 0,    whistleHz: 1500, whistleQ: 3,   wob: 0,   rate: 0.84, turb: 0.45, echo: 1 },
      'ballisticMid':   { gain: 1.95, maxDist: 70, crackle: 0.24, crackHz: 720,  roar: 1.1,  roarHz: 220, roarQ: 0.75, sub: 1.18, subHz: 158, sizzle: 0.18, sizzleHz: 1500, whistle: 0,    whistleHz: 900,  whistleQ: 3,   wob: 0,   rate: 0.72, turb: 0.55, echo: 1.2 },
      'ballisticSpace': { gain: 2.1,  maxDist: 80, crackle: 0.2,  crackHz: 580,  roar: 1.18, roarHz: 170, roarQ: 0.75, sub: 1.35, subHz: 137, sizzle: 0.13, sizzleHz: 1500, whistle: 0,    whistleHz: 900,  whistleQ: 3,   wob: 0,   rate: 0.64, turb: 0.62, echo: 1.45 },
      'arrow-2':        { gain: 1.6,  maxDist: 65, crackle: 0.45, crackHz: 1300, roar: 0.98, roarHz: 330, roarQ: 0.85, sub: 0.98, subHz: 160, sizzle: 0.36, sizzleHz: 1700, whistle: 0.35, whistleHz: 780,  whistleQ: 3,   wob: 90,  rate: 0.86, turb: 0.42, echo: 1.1 },
      'arrow-3':        { gain: 1.6,  maxDist: 65, crackle: 0.37, crackHz: 1020, roar: 1.02, roarHz: 260, roarQ: 0.85, sub: 1.1,  subHz: 148, sizzle: 0.26, sizzleHz: 1500, whistle: 0.28, whistleHz: 660,  whistleQ: 3,   wob: 80,  rate: 0.8,  turb: 0.42, echo: 1.1 },
      'davids-sling':   { gain: 1.7,  maxDist: 45, crackle: 0.28, crackHz: 1620, roar: 0.78, roarHz: 550, roarQ: 1.3,  sub: 0.47, subHz: 175, sizzle: 0.5,  sizzleHz: 1800, whistle: 1.7,  whistleHz: 1130, whistleQ: 3,   wob: 70,  rate: 0.95, turb: 0.26, echo: 0.9 }
    }
  };

  // Звук пуска по классам (у 'rocket' остаётся прежний удар зажигания внутри голоса шлейфа).
  // crack — сухой хлопок [уровень, Гц, с]; sweep — свистящий срыв воздуха [уровень, Гц0, Гц1, Гц2, с, Q];
  // sub — саб-бас [уровень, Гц0, Гц1, с]; blast — газовый удар о землю [уровень, Гц0, Гц1, нарастание с, с]
  const LAUNCH = {
    // «Гадр» и «Шахаб-3»: пуск как у «Хец-2» и «Хец-3» (по просьбе пользователя)
    'ballisticMid':   { gain: 5.2, maxDist: 110, loud: true, crack: [1.5, 850, 0.11], tear: [1.5, 1700, 650, 5.0], blast: [1.7, 2100, 420, 0.05, 5.3], sub: [0.55, 78, 32, 2.3], flutter: 0.45, echo: 1.1 },
    'ballisticSpace': { gain: 5.2, maxDist: 120, loud: true, crack: [1.4, 700, 0.12], tear: [1.35, 1350, 500, 5.6], blast: [1.85, 1700, 340, 0.06, 6.0], sub: [0.65, 70, 27, 2.7], flutter: 0.45, echo: 1.1 },
    // «Хец»: горячий старт из контейнера — удар зажигания, сразу широкополосный рёв с рвущимся треском, который держится и уходит вверх.
    // tear — треск [уровень, Гц0, Гц1, с]; flutter — неровность пламени (доля); саб только поддерживает, без «барабана»
    // «Тамир»: тот же характер, что у «Хец-3», но тише и короче (по просьбе пользователя)
    'iron-dome':      { gain: 0.75, maxDist: 40, loud: true, crack: [1.4, 800, 0.1], tear: [1.35, 1500, 650, 1.7], blast: [1.85, 1900, 420, 0.04, 2.0], sub: [0.6, 80, 36, 1.0], flutter: 0.45, echo: 1.1 },
    'uav-rato':       { gain: 1.1, maxDist: 40, loud: true, crack: [1.6, 1150, 0.09], tear: [1.4, 1900, 800, 2.3], blast: [1.6, 2200, 520, 0.03, 2.4], sub: [0.55, 88, 42, 0.8], flutter: 0.5, echo: 1.1 },
    'cruise-rato':    { gain: 2.6, maxDist: 60, loud: true, crack: [1.5, 850, 0.11], tear: [1.4, 1500, 600, 4.0], blast: [1.8, 1900, 400, 0.05, 4.3], sub: [0.6, 78, 34, 1.5], flutter: 0.45, echo: 1.1 },
    'arrow-2':        { gain: 5.2, maxDist: 100, loud: true, crack: [1.5, 850, 0.11], tear: [1.5, 1700, 650, 3.4], blast: [1.7, 2100, 420, 0.05, 3.6], sub: [0.55, 78, 32, 1.6], flutter: 0.45, echo: 1.1 },
    'arrow-3':        { gain: 5.2, maxDist: 100, loud: true, crack: [1.4, 700, 0.12], tear: [1.35, 1350, 500, 3.8], blast: [1.85, 1700, 340, 0.06, 4.2], sub: [0.65, 70, 27, 1.9], flutter: 0.45, echo: 1.1 },
    'davids-sling':   { gain: 1.5,  maxDist: 45, crack: [1.0, 1150, 0.18], sweep: [1.9, 1100, 2100, 2000, 0.45, 2.8] }
  };

  // Дальность по мощности ракеты: km — дальше не слышно, dk — спад 1 / (1 + d·dk).
  // Лёгкие на 10 км почти не слышны, средние слышны заметно дальше, тяжёлые — дальше всех.
  // Не действует в «Power» и трейлере: там звук сведён отдельно.
  const RANGE = {
    'iron-dome': { km: 12, dk: 0.85 }, 'rocket': { km: 12, dk: 0.85 },
    'uav-rato': { km: 14, dk: 0.8 }, 'cruise-rato': { km: 40, dk: 0.4 },
    'davids-sling': { km: 45, dk: 0.3 },
    'arrow-2': { km: 110, dk: 0.26 }, 'arrow-3': { km: 110, dk: 0.26 },
    'ballisticMid': { km: 130, dk: 0.24 }, 'ballisticSpace': { km: 130, dk: 0.24 }
  };
  const rolloff = (cls, d) => {
    const r = RANGE[cls] || RANGE.ballisticMid, x = d / r.km;
    if (x >= 1) return 0;
    const f = 1 - x * x;
    return (f * f) / (1 + d * r.dk);
  };

  const SOUND_MS = 343; // м/с: быстрее этой скорости ракета обгоняет собственный звук
  const SMALL = { 'iron-dome': true, 'rocket': true }; // малые ракеты: пуск — прежний удар зажигания внутри шлейфа

  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const airCutHz = (d) => clamp(11500 / (1 + Math.pow(d / 0.45, 1.25)), 260, 11500);

  function makeBuffers(ctx) {
    const sr = ctx.sampleRate;
    const make = (sec, fill, peak) => {
      const buf = ctx.createBuffer(1, Math.floor(sr * sec), sr);
      const d = buf.getChannelData(0);
      fill(d);
      let max = 1e-6;
      for (let i = 0; i < d.length; i++) max = Math.max(max, Math.abs(d[i]));
      for (let i = 0; i < d.length; i++) d[i] *= peak / max;
      return buf;
    };
    const perSample = (base) => Math.pow(base, 48000 / sr); // спад не зависит от частоты дискретизации
    const rateK = 48000 / sr;
    const crackle = make(5.5, (d) => {
      let burst = 0, spike = 0;
      const bd = perSample(0.9965), sd = perSample(0.80);
      for (let i = 0; i < d.length; i++) {
        if (Math.random() < 0.0025 * rateK) burst = 0.65 + Math.random() * 0.35;
        burst *= bd;
        if (Math.random() < (0.011 + burst * 0.022) * rateK) spike += (Math.random() < 0.72 ? 1 : -0.6) * (0.4 + Math.random() * 0.95);
        spike *= sd;
        d[i] = Math.tanh((spike + (Math.random() * 2 - 1) * (0.14 + burst * 0.25)) * 1.45);
      }
    }, 0.9);
    const pink = make(5.5, (d) => {
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < d.length; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.029; b1 = 0.985 * b1 + w * 0.032; b2 = 0.95 * b2 + w * 0.048;
        d[i] = b0 + b1 + b2 + w * 0.2;
      }
    }, 0.88);
    const brown = make(5.5, (d) => {
      let v = 0;
      for (let i = 0; i < d.length; i++) { v = (v + 0.028 * (Math.random() * 2 - 1)) / 1.028; d[i] = v; }
    }, 0.9);
    const turb = make(4.5, (d) => {
      let a = 0, b = 0, mean = 0;
      for (let i = 0; i < d.length; i++) {
        a = a * 0.992 + (Math.random() * 2 - 1) * 0.008;
        b = b * 0.985 + a * 0.015;
        d[i] = b; mean += b;
      }
      mean /= d.length;
      for (let i = 0; i < d.length; i++) d[i] -= mean;
    }, 0.85);
    return { crackle, pink, brown, turb };
  }

  class PlumeAudio {
    constructor(ctx, destination = ctx.destination) {
      this.ctx = ctx;
      this.buffers = makeBuffers(ctx);
      const sat = new Float32Array(2048), drive = 2.6;
      const norm = Math.max(Math.abs(Math.tanh(drive + 0.14)), Math.abs(Math.tanh(-drive + 0.14)));
      for (let i = 0; i < 2048; i++) { const x = (i * 2) / 2048 - 1; sat[i] = Math.tanh(x * drive + 0.14 * x * x) / norm; }

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -13; comp.knee.value = 18; comp.ratio.value = 5.5;
      comp.attack.value = 0.004; comp.release.value = 0.18;
      this.out = ctx.createGain();
      this.out.gain.value = CFG.masterGain;
      comp.connect(this.out).connect(destination);

      const filter = (type, f, q) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; if (q) n.Q.value = q; return n; };
      const gain = (v) => { const g = ctx.createGain(); g.gain.value = v; return g; };
      const lim = ctx.createDynamicsCompressor();
      lim.threshold.value = -5; lim.knee.value = 6; lim.ratio.value = 20;
      lim.attack.value = 0.003; lim.release.value = 0.25;
      const soft = ctx.createWaveShaper();
      const curve = new Float32Array(1024);
      for (let i = 0; i < 1024; i++) curve[i] = Math.tanh(((i * 2) / 1023 - 1) * 2);
      soft.curve = curve; soft.oversample = '2x';
      this.loudOut = gain(CFG.loudGain);
      lim.connect(gain(CFG.loudDrive)).connect(soft).connect(this.loudOut).connect(destination);
      this.lim = lim;
      const loop = (buffer) => {
        const s = ctx.createBufferSource();
        s.buffer = buffer; s.loop = true;
        s.start(0, Math.random() * buffer.duration * 0.8);
        return s;
      };

      // общая улица: три отражения
      this.echoIn = gain(1);
      for (const [delay, lp, level, pan] of CFG.echo) {
        const dn = ctx.createDelay(1.5);
        dn.delayTime.value = delay * (0.88 + Math.random() * 0.24);
        const p = ctx.createStereoPanner();
        p.pan.value = pan;
        this.echoIn.connect(dn).connect(filter('lowpass', lp)).connect(gain(level)).connect(p).connect(comp);
      }

      this.voices = [];
      for (let i = 0; i < CFG.voices; i++) {
        const v = { track: null, env: gain(0), airLP: filter('lowpass', 4000, 0.65), pan: ctx.createStereoPanner(), echo: gain(0) };
        const turbNode = gain(1);
        const turbSrc = loop(this.buffers.turb);
        turbSrc.playbackRate.value = 0.85 + Math.random() * 0.4;
        v.turbDepth = gain(0.34);
        turbSrc.connect(v.turbDepth).connect(turbNode.gain);
        turbNode.connect(v.env).connect(v.airLP).connect(v.pan).connect(comp);
        v.airLP.connect(v.echo).connect(this.echoIn);

        v.crackSrc = loop(this.buffers.crackle);
        v.crackBP = filter('bandpass', 2000, 0.65);
        const shaper = ctx.createWaveShaper();
        shaper.curve = sat;
        v.crackG = gain(0);
        v.crackSrc.connect(v.crackBP).connect(shaper).connect(v.crackG).connect(turbNode);
        v.roarSrc = loop(this.buffers.pink);
        v.roarBP = filter('bandpass', 450, 1);
        v.roarG = gain(0);
        v.roarSrc.connect(v.roarBP).connect(v.roarG).connect(turbNode);
        v.subSrc = loop(this.buffers.brown);
        v.subLP = filter('lowpass', 185, 0.7);
        v.subG = gain(0);
        v.subSrc.connect(v.subLP).connect(v.subG).connect(turbNode);
        v.sizzleSrc = loop(this.buffers.pink);
        v.sizzleG = gain(0);
        v.sizzleHP = filter('highpass', 1600);
        v.sizzleSrc.connect(v.sizzleHP).connect(v.sizzleG).connect(turbNode);
        // свист: узкая полоса шума, частота хаотично гуляет от буфера турбулентности
        v.whistleBP = filter('bandpass', 1500, 3);
        v.whistleG = gain(0);
        loop(this.buffers.pink).connect(v.whistleBP).connect(v.whistleG).connect(turbNode);
        v.wob = gain(0);
        const wobSrc = loop(this.buffers.turb);
        wobSrc.playbackRate.value = 0.6 + Math.random() * 0.5;
        wobSrc.connect(v.wob).connect(v.whistleBP.frequency);

        // хлопок конуса Маха и удар зажигания: постоянные источники за закрытыми «воротами»
        v.boomG = gain(0);
        v.boomLP = filter('lowpass', 2500, 0.5);
        loop(this.buffers.crackle).connect(v.boomLP).connect(v.boomG).connect(v.pan);
        const osc = ctx.createOscillator();
        osc.frequency.value = 55;
        v.thumpG = gain(0);
        osc.connect(v.thumpG).connect(v.pan);
        loop(this.buffers.brown).connect(v.thumpG);
        osc.start();
        v.pan.connect(comp);
        this.voices.push(v);
      }

      for (const v of this.voices) { v.bridge = gain(0); v.pan.connect(v.bridge).connect(lim); }

      // стартовые хлопки: постоянные источники, пуск — только автоматизация громкости и частот
      this.launchers = [];
      for (let i = 0; i < CFG.launchVoices; i++) {
        const L = { pan: ctx.createStereoPanner(), air: filter('lowpass', 8000, 0.5), echo: gain(0), busyUntil: 0, amp: 0, len: 1 };
        L.toMix = gain(1); L.toLoud = gain(0);
        L.air.connect(L.pan);
        L.pan.connect(L.toMix).connect(comp);
        L.pan.connect(L.toLoud).connect(lim);
        L.air.connect(L.echo).connect(this.echoIn);
        L.crackF = filter('bandpass', 1500, 0.8); L.crackG = gain(0);
        loop(this.buffers.crackle).connect(L.crackF).connect(L.crackG).connect(L.air);
        loop(this.buffers.brown).connect(L.crackF); // для низкого хлопка контейнера (80–160 Гц)
        L.sweepF = filter('bandpass', 1000, 3); L.sweepG = gain(0);
        loop(this.buffers.pink).connect(L.sweepF).connect(L.sweepG).connect(L.air);
        L.turb = gain(1); L.flut = gain(0);
        L.turb.connect(L.air);
        loop(this.buffers.turb).connect(L.flut).connect(L.turb.gain);
        L.tearF = filter('bandpass', 1500, 0.5); L.tearG = gain(0);
        loop(this.buffers.crackle).connect(L.tearF).connect(L.tearG).connect(L.turb);
        L.blastF = filter('lowpass', 400, 0.7); L.blastG = gain(0);
        loop(this.buffers.brown).connect(L.blastF).connect(L.blastG).connect(L.turb);
        loop(this.buffers.pink).connect(L.blastF);
        L.osc = ctx.createOscillator(); L.osc.frequency.value = 60;
        const sh = ctx.createWaveShaper(); sh.curve = sat;
        L.subG = gain(0);
        L.osc.connect(sh).connect(L.subG).connect(L.air);
        L.osc.start();
        this.launchers.push(L);
      }

      const N = CFG.historySize;
      this.tracks = [];
      for (let i = 0; i < CFG.trackSlots; i++) {
        this.tracks.push({
          owner: null, sup: false, known: false, vx: 0, vy: 0, vz: 0, vt: 0, n: 0, step: CFG.historyStepSec, lastT: 0, seen: 0, voice: -1, cls: 'ballisticMid',
          t: new Float64Array(N), x: new Float32Array(N), y: new Float32Array(N), z: new Float32Array(N), p: new Float32Array(N),
          boomDone: false, igniteDone: false, heard: false, dead: false, deadT: 0, deadX: 0, deadY: 0, deadZ: 0,
          hVol: 0, hDist: 0, hPan: 0, hDoppler: 1, hAlt: 0, hPow: 0, boom: 0, ignite: 0, launched: false, launchAt: -1
        });
      }
      this.now = 0;       // часы симуляции, с
      this.frame = 0;
      this.muted = true;
      this.lastBooms = 0; // сколько хлопков конуса Маха было (для проверки)
    }

    begin(simDt) {
      this.now += simDt;
      this.frame++;
    }

    // Живая ракета в этом кадре: позиция в единицах сцены, power 0…1 — тяга
    feed(owner, x, y, z, cls, power, followed = false, camPos = null, kmToUnits = 1) {
      let tr = owner._plumeTrack;
      if (!tr || tr.owner !== owner) {
        tr = this._slot(x, y, z, followed, camPos);
        if (!tr) return; // все слоты заняты более близкими
        const again = owner._plumeTrack !== undefined; // ракета уже была в небе: пуск второй раз не играется
        owner._plumeTrack = tr;
        tr.owner = owner; tr.n = 0; tr.step = CFG.historyStepSec; tr.voice = -1; tr.hVol = 0;
        tr.sup = false; tr.known = false; tr.vx = 0; tr.vy = 0; tr.vz = 0;
        tr.boomDone = again; tr.igniteDone = again; tr.heard = false; tr.dead = false; tr.launched = again; tr.launchAt = -1;
      }
      // скорость по соседним кадрам, м/с (без новых объектов)
      else if (this.now > tr.vt) {
        const k = 1000 / (kmToUnits * (this.now - tr.vt));
        tr.vx = (x - tr.cx) * k; tr.vy = (y - tr.cy) * k; tr.vz = (z - tr.cz) * k;
        tr.known = true;
        if (tr.vx * tr.vx + tr.vy * tr.vy + tr.vz * tr.vz > SOUND_MS * SOUND_MS) tr.sup = true; // раз стала сверхзвуковой — дальше только по физике задержки
      }
      tr.vt = this.now;
      tr.seen = this.frame;
      tr.cls = CFG.classes[cls] ? cls : 'ballisticMid';
      tr.cx = x; tr.cy = y; tr.cz = z; tr.cp = power;
      tr.followed = followed;
      // сверхзвуковую (и пока скорость неизвестна) без слежения «вблизи без задержки» не слышно
      // с задержкой звука пуск тяжёлой ракеты рядом тоже слышен по расстоянию; сразу — только та, за которой летит камера
      tr.near = followed || (!!camPos && !this._delayOn() && !SMALL[tr.cls] && Math.hypot(x - camPos.x, y - camPos.y, z - camPos.z) < CFG.nearKm * kmToUnits);
      if (tr.n && this.now - tr.lastT < tr.step) return;
      if (tr.n >= CFG.historySize) { // прореживаем: история от самого старта сохраняется
        let k = 0;
        for (let i = 0; i < tr.n; i += 2, k++) { tr.t[k] = tr.t[i]; tr.x[k] = tr.x[i]; tr.y[k] = tr.y[i]; tr.z[k] = tr.z[i]; tr.p[k] = tr.p[i]; }
        tr.n = k; tr.step *= 2;
      }
      const n = tr.n++;
      tr.t[n] = this.now; tr.x[n] = x; tr.y[n] = y; tr.z[n] = z; tr.p[n] = power;
      tr.lastT = this.now;
    }

    // «Sound delay» включён и это обычная игра (кино-сцены звучат по-прежнему)
    _delayOn() {
      const C = window.INTERCEPT_AUDIO_CONFIG;
      return !this.film && !(C && !C.speedOfSoundEnabled);
    }

    // Свободный слот; если их нет — давно не обновлявшийся, затем самый дальний от камеры (никогда не тот, за кем следят)
    _slot(x, y, z, followed, camPos) {
      let stale = null, far = null, farD = -1;
      for (let i = 0; i < this.tracks.length; i++) {
        const q = this.tracks[i];
        if (!q.owner) return q;
        if (q.seen < this.frame - 1) { if (!stale || q.hVol < stale.hVol) stale = q; }
        else if (!q.followed && camPos) {
          const d = (q.cx - camPos.x) ** 2 + (q.cy - camPos.y) ** 2 + (q.cz - camPos.z) ** 2;
          if (d > farD) { farD = d; far = q; }
        }
      }
      if (stale) return stale;
      if (!far) return null;
      return followed || (x - camPos.x) ** 2 + (y - camPos.y) ** 2 + (z - camPos.z) ** 2 < farD * 0.64 ? far : null;
    }

    // Ракета взорвалась: мотор замолкает, когда до камеры доходит звук взрыва (в замедлении — сразу)
    // источник замолчал (двигатель не работает): голос гаснет за ~0,15 с
    drop(owner) {
      for (let i = 0; i < this.tracks.length; i++) if (this.tracks[i].owner === owner) this.tracks[i].owner = null;
    }

    kill(owner, x, y, z) {
      for (let i = 0; i < this.tracks.length; i++) {
        const tr = this.tracks[i];
        if (tr.owner !== owner) continue;
        tr.dead = true; tr.deadT = this.now; tr.deadX = x; tr.deadY = y; tr.deadZ = z;
      }
    }

    // Когда звук точки i дойдёт до камеры (часы симуляции)
    _arrival(tr, i, c, kmToUnits, camKm, instant) {
      const dx = tr.x[i] - c.x, dy = tr.y[i] - c.y, dz = tr.z[i] - c.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) / kmToUnits;
      let lag = dist / window.interceptAudioMath.meanSoundKmS(Math.max(0, tr.y[i] / kmToUnits), camKm);
      const M = window.INTERCEPT_AUDIO_CONFIG && window.INTERCEPT_AUDIO_CONFIG.lagMap; // сжатая задержка Power 5
      if (M) lag = M(lag);
      return tr.t[i] + (instant ? Math.min(CFG.cinematicMaxLagSec, lag * CFG.cinematicLagK) : lag);
    }

    _hear(tr, camera, kmToUnits, camKm, instant, airK) {
      tr.hVol = 0; tr.boom = 0; tr.ignite = 0;
      const c = camera.position, T = this.now, n = tr.n;
      tr.hHull = 0;
      if (tr.near && !tr.dead && tr.seen !== this.frame) { tr.owner = null; return; } // ступень отделилась или ракета исчезла без взрыва
      if (tr.dead) {
        let at = tr.deadT;
        if (!instant) {
          const dx = tr.deadX - c.x, dy = tr.deadY - c.y, dz = tr.deadZ - c.z;
          const lag = Math.sqrt(dx * dx + dy * dy + dz * dz) / kmToUnits / window.interceptAudioMath.meanSoundKmS(Math.max(0, tr.deadY / kmToUnits), camKm);
          const M = window.INTERCEPT_AUDIO_CONFIG && window.INTERCEPT_AUDIO_CONFIG.lagMap;
          at += M ? M(lag) : lag;
        }
        if (T >= at) { tr.owner = null; return; } // голос гаснет за ~0,15 с, остаток истории не звучит
      }
      if (!n) return;
      let a = this._arrival(tr, 0, c, kmToUnits, camKm, instant);
      const first = a;
      if (!tr.launched && a <= T) { tr.launched = true; if (LAUNCH[tr.cls]) { this._launchFrom(tr, camera, kmToUnits, airK); tr.launchAt = this.ctx.currentTime; } }
      if (tr.sup && !tr.followed && this._delayOn()) {
        // конус Маха: пока ракета сближается с камерой быстрее звука, её мотора не слышно; дальше — только дошедший звук
        const dx = c.x - tr.cx, dy = c.y - tr.cy, dz = c.z - tr.cz;
        if (tr.vx * dx + tr.vy * dy + tr.vz * dz > SOUND_MS * Math.sqrt(dx * dx + dy * dy + dz * dz)) return;
        this._hearLagged(tr, camera, kmToUnits, camKm, false, airK, this._arrival(tr, 0, c, kmToUnits, camKm, false)); // и в замедлении с настоящей задержкой
        return;
      }
      if (!tr.near) { this._hearLagged(tr, camera, kmToUnits, camKm, instant, airK, first); return; }
      if (tr.followed) { this._hearNear(tr, camera, kmToUnits, airK); return; }
      // без слежения: у края ближней зоны громкость плавно переходит в задержанный звук, без скачка
      this._hearLagged(tr, camera, kmToUnits, camKm, instant, airK, first);
      if (!tr.owner) return;
      const vol = tr.hVol, dist = tr.hDist, alt = tr.hAlt, pan = tr.hPan, dop = tr.hDoppler, pow = tr.hPow;
      this._hearNear(tr, camera, kmToUnits, airK);
      tr.hVol *= clamp((CFG.nearKm - tr.hDist) / CFG.nearFadeKm, 0, 1);
      if (tr.hVol < vol) { tr.hVol = vol; tr.hDist = dist; tr.hAlt = alt; tr.hPan = pan; tr.hDoppler = dop; tr.hPow = pow; tr.hHull = 0; }
    }

    // Звук с запаздыванием по скорости звука: по истории траектории и текущему положению камеры
    _hearLagged(tr, camera, kmToUnits, camKm, instant, airK, first) {
      const c = camera.position, T = this.now, n = tr.n;
      let found = -1, frac = 0, slope = 1, a = first;
      let anyPending = a > T;
      if (instant) {
        // монотонно: слышна самая свежая дошедшая точка
        for (let i = n - 1; i >= 0; i--) {
          if (this._arrival(tr, i, c, kmToUnits, camKm, true) <= T) { found = i; break; }
          anyPending = true;
        }
      } else {
        // у сверхзвуковой ракеты сразу доходят две ветви (за конусом Маха): слышна ближайшая к камере, она громче
        let bestD = Infinity;
        for (let i = 1; i < n; i++) {
          const b = this._arrival(tr, i, c, kmToUnits, camKm, false);
          if (b > T) anyPending = true;
          if ((a - T) * (b - T) <= 0 && a !== b) {
            const f = (T - a) / (b - a);
            const d = Math.hypot(tr.x[i - 1] + (tr.x[i] - tr.x[i - 1]) * f - c.x, tr.y[i - 1] + (tr.y[i] - tr.y[i - 1]) * f - c.y, tr.z[i - 1] + (tr.z[i] - tr.z[i - 1]) * f - c.z);
            if (d < bestD) {
              bestD = d; found = i - 1; frac = f;
              slope = (b - a) / Math.max(1e-3, tr.t[i] - tr.t[i - 1]);
            }
          }
          a = b;
        }
        if (found >= 0 && !tr.boomDone && !tr.heard && found >= 2 && first > T + 0.08) tr.boom = 1;
      }
      const alive = tr.seen === this.frame;
      if (found < 0) {
        if (!alive && !anyPending) tr.owner = null; // весь звук уже прошёл
        return;
      }
      if (instant && !alive && T - tr.t[n - 1] > 0.5) { tr.owner = null; return; }
      tr.heard = true;
      const j = Math.min(n - 1, found + 1);
      const x = tr.x[found] + (tr.x[j] - tr.x[found]) * frac;
      const y = tr.y[found] + (tr.y[j] - tr.y[found]) * frac;
      const z = tr.z[found] + (tr.z[j] - tr.z[found]) * frac;
      const te = tr.t[found] + (tr.t[j] - tr.t[found]) * frac;
      const dx = x - c.x, dy = y - c.y, dz = z - c.z;
      const du = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const dist = du / kmToUnits;
      const k = CFG.classes[tr.cls];
      if (dist > (this.film ? k.maxDist : (RANGE[tr.cls] || RANGE.ballisticMid).km)) return;
      const m = camera.matrixWorld.elements;
      tr.hDist = dist;
      tr.hAlt = Math.max(0, y / kmToUnits);
      tr.hPan = du > 1e-9 ? (dx * m[0] + dy * m[1] + dz * m[2]) / du : 0;
      tr.hDoppler = instant ? 1 : clamp(1 / Math.max(0.2, Math.abs(slope)), 0.65, 1.5);
      tr.hPow = tr.p[found];
      const air = airK(tr.hAlt);
      tr.hVol = k.gain * tr.hPow * air * (this.film ? 1 / (1 + dist * CFG.distK) : rolloff(tr.cls, dist));
      if (!tr.igniteDone && SMALL[tr.cls] && !LAUNCH[tr.cls] && !(tr.owner && tr.owner.noSmoke)) { // ракета Power 4 уже в полёте: без хлопка зажигания
        if (te - tr.t[0] < 0.5) tr.ignite = 1;
        tr.igniteDone = true;
      }
    }

    _hearNear(tr, camera, kmToUnits, airK) {
      const c = camera.position, k = CFG.classes[tr.cls], m = camera.matrixWorld.elements;
      const dx = tr.cx - c.x, dy = tr.cy - c.y, dz = tr.cz - c.z;
      const du = Math.sqrt(dx * dx + dy * dy + dz * dz);
      let dist = du / kmToUnits;
      const realKm = dist; // при слежении тембр «вблизи», но громкость — по настоящему расстоянию до камеры
      if (tr.followed) dist = Math.min(dist, CFG.followMaxKm);
      tr.heard = true;
      tr.hDist = dist;
      tr.hAlt = Math.max(0, tr.cy / kmToUnits);
      tr.hPan = du > 1e-9 ? (dx * m[0] + dy * m[1] + dz * m[2]) / du : 0;
      tr.hDoppler = 1;
      const air = airK(tr.hAlt);
      tr.hHull = 1 - clamp(air / 0.6, 0, 1);
      tr.hPow = Math.max(tr.cp, 0.4);
      tr.hVol = (k.gain * tr.hPow * Math.max(air, CFG.nearAirFloor)) / (1 + dist * CFG.distK);
      const far = clamp((CFG.followMuteKm - realKm) / (CFG.followMuteKm - CFG.followFullKm), 0, 1);
      tr.hVol *= far * far;
      if (!tr.igniteDone && SMALL[tr.cls] && !LAUNCH[tr.cls] && !(tr.owner && tr.owner.noSmoke)) { // ракета Power 4 уже в полёте: без хлопка зажигания
        if (this.now - tr.t[0] < 0.5) tr.ignite = 1;
        tr.igniteDone = true;
      }
    }

    // airK(altKm) — ослабление по разрежённости воздуха (0 в вакууме)
    end(simDt, camera, kmToUnits, instant, airK) {
      const now = this.ctx.currentTime;
      if (!(simDt > 0)) { this.mute(); return; }
      if (this.muted) { this.muted = false; this.loudOut.gain.cancelScheduledValues(now); this.loudOut.gain.setTargetAtTime(CFG.loudGain, now, 0.02); this.out.gain.cancelScheduledValues(now); this.out.gain.setTargetAtTime(CFG.masterGain, now, 0.02); }
      const camKm = Math.max(0, camera.position.y / kmToUnits);
      const cine = instant && CFG.cinematicInstantAudio;
      const lagOff = window.INTERCEPT_AUDIO_CONFIG && !window.INTERCEPT_AUDIO_CONFIG.speedOfSoundEnabled;
      const full = now - (this.lastHear || 0) >= CFG.hearEverySec;
      if (full) this.lastHear = now;
      for (let i = 0; i < this.tracks.length; i++) {
        const tr = this.tracks[i];
        if (tr.owner && (full || tr.followed || tr.near || i < 64)) this._hear(tr, camera, kmToUnits, camKm, cine || lagOff, airK);
      }
      const limit = this.film ? CFG.filmVoices : this.voices.length;
      // свободные голоса — самым громким дорожкам; занятый голос держится за своей ракетой
      for (let i = 0; i < this.voices.length; i++) {
        const v = this.voices[i], tr = v.track;
        if (tr && (!tr.owner || tr.voice !== i || tr.hVol <= 0.002)) { tr.voice = -1; v.track = null; this._quiet(v, now); }
      }
      for (let i = 0; i < limit; i++) {
        const v = this.voices[i];
        if (v.track) continue;
        let best = null;
        for (let k = 0; k < this.tracks.length; k++) {
          const tr = this.tracks[k];
          if (tr.owner && tr.voice < 0 && tr.hVol > 0.002 && (!best || tr.hVol > best.hVol)) best = tr;
        }
        if (!best) break;
        v.track = best; best.voice = i;
      }
      // все каналы заняты: заметно более громкая (близкая) ракета забирает самый тихий — не «кто первый взлетел»
      for (let n = 0; n < 4 && !this.film; n++) {
        let best = null, q = -1;
        for (let k = 0; k < this.tracks.length; k++) {
          const tr = this.tracks[k];
          if (tr.owner && tr.voice < 0 && tr.hVol > 0.002 && (!best || tr.hVol > best.hVol)) best = tr;
        }
        if (!best) break;
        for (let i = 0; i < limit; i++) {
          const t = this.voices[i].track;
          if (t && !t.followed && (q < 0 || t.hVol < this.voices[q].track.hVol)) q = i;
        }
        if (q < 0 || best.hVol <= this.voices[q].track.hVol * CFG.stealRatio) break;
        this.voices[q].track.voice = -1;
        this.voices[q].track = best; best.voice = q;
      }
      for (let k = 0; k < this.tracks.length; k++) {
        const tr = this.tracks[k];
        if (!tr.owner || !tr.followed || tr.voice >= 0 || tr.hVol <= 0.002) continue;
        let q = 0;
        for (let i = 0; i < limit; i++) {
          const t = this.voices[i].track;
          if (!t) { q = i; break; }
          if (t.hVol < this.voices[q].track.hVol) q = i;
        }
        if (this.voices[q].track) this.voices[q].track.voice = -1;
        this.voices[q].track = tr; tr.voice = q;
      }
      for (let i = 0; i < this.voices.length; i++) if (this.voices[i].track) this._drive(this.voices[i], now);
    }

    _drive(v, now) {
      const tr = v.track, k = CFG.classes[tr.cls];
      const to = (p, x, t) => p.setTargetAtTime(x, now, t);
      const hull = tr.hHull || 0, open = 1 - hull;
      const coast = tr.hPow < 0.3 ? 1 : 0; // двигатель погас — остаётся свист воздуха
      const r = k.rate * tr.hDoppler;
      // «Праща» после бустера: меньше низа и рёва, свист выше
      const sustain = tr.cls === 'davids-sling' && tr.hPow < 0.9 && !coast ? 1 : 0;
      const cut = airCutHz(tr.hDist) * open + CFG.hullHz * hull;
      // спад мягче подъёма; дошедший конус Маха открывается за ~45 мс
      to(v.env.gain, tr.hVol, tr.hVol < v.env.gain.value ? 0.25 : tr.sup && !tr.followed && v.env.gain.value < 0.002 ? 0.015 : 0.12);
      const B = CFG.bridge, age = now - tr.launchAt;
      const br = tr.launchAt >= 0 && B.gain[tr.cls] ? B.gain[tr.cls] * clamp(age / B.riseSec, 0, 1) * Math.exp(-Math.max(0, age - B.holdSec) / B.tauSec) : 0;
      to(v.bridge.gain, br, 0.15);
      to(v.airLP.frequency, cut, 0.15);
      to(v.pan.pan, clamp(tr.hPan, -1, 1), 0.12);
      to(v.echo.gain, tr.hAlt < CFG.echoMaxAltKm ? k.echo : 0, 0.2);
      to(v.crackG.gain, k.crackle * (1 - coast) * open, 0.05);
      to(v.crackBP.frequency, k.crackHz * tr.hDoppler, 0.1);
      to(v.crackSrc.playbackRate, r, 0.1);
      to(v.roarG.gain, k.roar * (1 - 0.6 * coast) * (1 - 0.2 * sustain), 0.05);
      to(v.roarBP.frequency, k.roarHz * tr.hDoppler * (coast ? 2.2 : 1), 0.1);
      to(v.roarBP.Q, coast ? 3 : k.roarQ, 0.2);
      to(v.roarSrc.playbackRate, r, 0.1);
      to(v.subG.gain, k.sub * (1 - coast) * (1 - 0.3 * sustain) * (1 + 0.6 * hull), 0.05);
      to(v.subLP.frequency, k.subHz, 0.1);
      to(v.subSrc.playbackRate, 0.9 * r, 0.1);
      to(v.sizzleG.gain, k.sizzle * clamp(1.35 / (1 + tr.hDist), 0.15, 1) * open, 0.05);
      to(v.sizzleSrc.playbackRate, 1.18 * r, 0.1);
      to(v.sizzleHP.frequency, k.sizzleHz, 0.1);
      to(v.whistleG.gain, k.whistle * (1 - coast) * open, 0.05);
      to(v.whistleBP.frequency, k.whistleHz * tr.hDoppler * (sustain ? 1.15 : 1), 0.1);
      to(v.whistleBP.Q, k.whistleQ, 0.2);
      to(v.wob.gain, k.wob, 0.2);
      to(v.turbDepth.gain, k.turb, 0.2);
      if (tr.boom) { tr.boom = 0; tr.boomDone = true; this.lastBooms++; this._boom(v, now, tr); }
      if (tr.ignite) { tr.ignite = 0; this._ignite(v, now, tr); }
    }

    // N-волна: два резких удара с разрывом ~60 мс
    _boom(v, now, tr) {
      const a = CFG.boomGain / (1 + tr.hDist * CFG.distK * 0.5);
      const g = v.boomG.gain;
      v.boomLP.frequency.setValueAtTime(Math.max(600, airCutHz(tr.hDist)), now);
      g.cancelScheduledValues(now);
      g.setValueAtTime(0.0001, now);
      g.linearRampToValueAtTime(a, now + 0.003);
      g.exponentialRampToValueAtTime(a * 0.03, now + 0.045);
      g.linearRampToValueAtTime(a * 0.8, now + 0.062);
      g.exponentialRampToValueAtTime(0.0001, now + 0.34);
      g.setValueAtTime(0, now + 0.36);
    }

    _ignite(v, now, tr) {
      const a = CFG.ignitionGain * Math.min(1, tr.hVol * 3) * 0.7;
      const g = v.thumpG.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(0.0001, now);
      g.linearRampToValueAtTime(a * 0.6, now + 0.02);
      g.exponentialRampToValueAtTime(0.0001, now + 0.6);
      g.setValueAtTime(0, now + 0.62);
    }

    // Пуск дошёл до камеры: громкость и фильтр по дистанции до пусковой
    _launchFrom(tr, camera, kmToUnits, airK) {
      const dx = tr.x[0] - camera.position.x, dy = tr.y[0] - camera.position.y, dz = tr.z[0] - camera.position.z;
      const du = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const m = camera.matrixWorld.elements;
      this.playLaunch(tr.cls, du / kmToUnits, du > 1e-9 ? (dx * m[0] + dy * m[1] + dz * m[2]) / du : 0, airK(Math.max(0, tr.y[0] / kmToUnits)));
    }

    playLaunch(cls, distKm, pan = 0, air = 1) {
      const P = LAUNCH[cls];
      if (!P || distKm > (this.film ? P.maxDist : (RANGE[cls] || RANGE.ballisticMid).km) || air <= 0.01) return;
      // Power 5: залп дальних «Тамиров» приходит разом и звучит как взрыв до перехвата — его не играем
      if (cls === 'iron-dome' && distKm > 2 && window.INTERCEPT_AUDIO_CONFIG && window.INTERCEPT_AUDIO_CONFIG.lagMap) return;
      const now = this.ctx.currentTime + 0.005;
      const a = (cls === 'davids-sling' && !this.film ? 2.2 : 1) * P.gain * air * (this.film ? 1 / (1 + distKm * CFG.distK * (P.loud ? 0.45 : 0.7)) : rolloff(cls, distKm));
      // свободный канал; если все заняты — вытесняется самый тихий сейчас, а более тихий новый пуск пропускается
      let L = null, low = Infinity;
      const count = this.film ? CFG.filmLaunchVoices : this.launchers.length;
      for (let i = 0; i < count; i++) {
        const q = this.launchers[i];
        const left = q.busyUntil > now ? q.amp * (q.busyUntil - now) / q.len : 0;
        if (left < low) { low = left; L = q; }
      }
      if (low > a) return;
      const env = (param, peak, attack, sec) => {
        param.cancelScheduledValues(now);
        param.setValueAtTime(0.0001, now);
        param.linearRampToValueAtTime(Math.max(0.0002, peak), now + attack);
        param.exponentialRampToValueAtTime(0.0001, now + sec);
        param.setValueAtTime(0, now + sec + 0.01);
      };
      const freq = (param, f0, f1, sec) => {
        param.cancelScheduledValues(now);
        param.setValueAtTime(f0, now);
        param.exponentialRampToValueAtTime(f1, now + sec);
      };
      L.air.frequency.setValueAtTime(clamp(airCutHz(distKm) * (P.maxDist > 40 ? 1.4 : 1), 300, 11500), now);
      L.pan.pan.setValueAtTime(clamp(pan, -1, 1), now);
      L.toMix.gain.setValueAtTime(P.loud ? 0 : 1, now);
      L.toLoud.gain.setValueAtTime(P.loud ? 1 : 0, now);
      L.echo.gain.setValueAtTime((P.echo || 0.5) * (P.loud ? 0.12 : 1), now);
      let len = 0;
      L.flut.gain.setValueAtTime(P.flutter || 0, now);
      // рёв, который держится: быстрый подъём, медленный спад, пока ракета уходит
      const hold = (param, peak, attack, sec) => {
        param.cancelScheduledValues(now);
        param.setValueAtTime(0.0001, now);
        param.linearRampToValueAtTime(Math.max(0.0002, peak), now + attack);
        param.linearRampToValueAtTime(Math.max(0.0002, peak * 0.5), now + sec * 0.5);
        param.exponentialRampToValueAtTime(0.0001, now + sec);
        param.setValueAtTime(0, now + sec + 0.01);
      };
      for (const p of [L.tearG.gain, L.crackG.gain, L.sweepG.gain, L.blastG.gain, L.subG.gain]) { p.cancelScheduledValues(now); p.setValueAtTime(0, now); }
      if (P.crack) {
        const [lvl, hz, sec] = P.crack;
        L.crackF.frequency.setValueAtTime(hz, now);
        env(L.crackG.gain, a * lvl * (hz < 300 ? 2.2 : 1), 0.004, sec);
        len = Math.max(len, sec);
      }
      if (P.sweep) {
        const [lvl, f0, f1, f2, sec, q] = P.sweep;
        L.sweepF.Q.setValueAtTime(q, now);
        L.sweepF.frequency.cancelScheduledValues(now);
        L.sweepF.frequency.setValueAtTime(f0, now);
        L.sweepF.frequency.exponentialRampToValueAtTime(f1, now + sec * 0.5);
        L.sweepF.frequency.exponentialRampToValueAtTime(f2, now + sec);
        env(L.sweepG.gain, a * lvl, sec * 0.2, sec * 1.25);
        len = Math.max(len, sec * 1.25);
      }
      if (P.sub) {
        const [lvl, f0, f1, sec] = P.sub;
        freq(L.osc.frequency, f0, f1, sec * 0.7);
        env(L.subG.gain, a * lvl, 0.02, sec);
        len = Math.max(len, sec);
      }
      if (P.tear) {
        const [lvl, f0, f1, sec] = P.tear;
        freq(L.tearF.frequency, f0, f1, sec);
        hold(L.tearG.gain, a * lvl, 0.08, sec);
        len = Math.max(len, sec);
      }
      if (P.blast) {
        const [lvl, f0, f1, attack, sec] = P.blast;
        freq(L.blastF.frequency, f0, f1, Math.max(attack, sec * 0.6));
        (P.tear ? hold : env)(L.blastG.gain, a * lvl, attack, sec);
        len = Math.max(len, sec);
      }
      L.busyUntil = now + len; L.len = Math.max(0.1, len); L.amp = a;
    }

    // Проверка из консоли: пуск класса и 4,5 с его шлейфа
    test(cls = 'rocket', distKm = 0.8, pan = 0) {
      const k = CFG.classes[cls];
      if (!k) return;
      const now = this.ctx.currentTime;
      this.muted = false;
      this.out.gain.cancelScheduledValues(now);
      this.out.gain.setValueAtTime(CFG.masterGain, now);
      this.loudOut.gain.cancelScheduledValues(now);
      this.loudOut.gain.setValueAtTime(CFG.loudGain, now);
      let v = this.voices.find((q) => !q.track);
      if (!v) v = this.voices[0];
      const tr = { cls, hVol: k.gain / (1 + distKm * CFG.distK), hDist: distKm, hPan: pan, hDoppler: 1, hAlt: 0, hPow: 1, boom: 0, ignite: SMALL[cls] ? 1 : 0 };
      if (LAUNCH[cls]) this.playLaunch(cls, distKm, pan, 1);
      v.track = tr; this._drive(v, now); v.track = null;
      v.env.gain.setTargetAtTime(0, now + 4.5, 0.25);
      v.echo.gain.setTargetAtTime(0, now + 4.5, 0.25);
    }

    _quiet(v, now) {
      v.bridge.gain.setTargetAtTime(0, now, 0.08);
      v.env.gain.setTargetAtTime(0, now, 0.2);
      v.echo.gain.setTargetAtTime(0, now, 0.08);
    }

    // пауза: всё гаснет без щелчка (вместе с эхом)
    mute() {
      if (this.muted) return;
      this.muted = true;
      const now = this.ctx.currentTime;
      this.out.gain.cancelScheduledValues(now);
      this.out.gain.setTargetAtTime(0, now, 0.015);
      this.loudOut.gain.cancelScheduledValues(now);
      this.loudOut.gain.setTargetAtTime(0, now, 0.015);
    }

    clear() {
      const now = this.ctx.currentTime;
      this.mute();
      for (const L of this.launchers) {
        L.busyUntil = 0;
        for (const p of [L.tearG.gain, L.crackG.gain, L.sweepG.gain, L.blastG.gain, L.subG.gain, L.echo.gain]) { p.cancelScheduledValues(now); p.setTargetAtTime(0, now, 0.01); }
      }
      for (let i = 0; i < this.tracks.length; i++) { const tr = this.tracks[i]; tr.owner = null; tr.voice = -1; tr.n = 0; }
      for (let i = 0; i < this.voices.length; i++) {
        const v = this.voices[i];
        v.track = null;
        for (const p of [v.env.gain, v.echo.gain, v.boomG.gain, v.thumpG.gain]) { p.cancelScheduledValues(now); p.setTargetAtTime(0, now, 0.01); }
      }
    }
  }

  window.PLUME_AUDIO_CONFIG = CFG;
  window.LAUNCH_AUDIO_CONFIG = LAUNCH;
  window.PlumeAudio = PlumeAudio;
})();
