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
    trackSlots: 24,
    voices: 5,
    maxDistKm: 40,
    distK: 0.85,                   // громкость 1 / (1 + d·distK)
    masterGain: 0.5,
    turbDepth: 0.34,
    boomGain: 1.1,
    ignitionGain: 0.9,
    echo: [[0.19, 980, 0.15, -0.45], [0.41, 640, 0.105, 0.5], [0.74, 420, 0.07, -0.25]], // с, Гц, доля, панорама
    echoMaxAltKm: 3,
    classes: {
      // треск, частота треска, рёв, частота и добротность рёва, низ, срез низа, свист, скорость буфера
      'tamir':   { crackle: 1.0,  crackHz: 2300, roar: 0.6,  roarHz: 470, roarQ: 1.05, sub: 0.45, subHz: 190, sizzle: 0.6,  rate: 1.08 },
      'grad':    { crackle: 0.9,  crackHz: 1900, roar: 0.62, roarHz: 390, roarQ: 1.0,  sub: 0.55, subHz: 185, sizzle: 0.45, rate: 0.98 },
      'stunner': { crackle: 0.5,  crackHz: 2600, roar: 0.95, roarHz: 900, roarQ: 2.4,  sub: 0.5,  subHz: 170, sizzle: 0.75, rate: 1.02 },
      'heavy':   { crackle: 0.6,  crackHz: 1150, roar: 0.85, roarHz: 250, roarQ: 0.9,  sub: 1.15, subHz: 140, sizzle: 0.22, rate: 0.82 }
    }
  };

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
    constructor(ctx) {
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
      comp.connect(this.out).connect(ctx.destination);

      const filter = (type, f, q) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; if (q) n.Q.value = q; return n; };
      const gain = (v) => { const g = ctx.createGain(); g.gain.value = v; return g; };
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
        turbSrc.connect(gain(CFG.turbDepth)).connect(turbNode.gain);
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
        v.sizzleSrc.connect(filter('highpass', 1600)).connect(v.sizzleG).connect(turbNode);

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

      const N = CFG.historySize;
      this.tracks = [];
      for (let i = 0; i < CFG.trackSlots; i++) {
        this.tracks.push({
          owner: null, n: 0, step: CFG.historyStepSec, lastT: 0, seen: 0, voice: -1, cls: 'heavy',
          t: new Float64Array(N), x: new Float32Array(N), y: new Float32Array(N), z: new Float32Array(N), p: new Float32Array(N),
          boomDone: false, igniteDone: false, heard: false, dead: false, deadT: 0, deadX: 0, deadY: 0, deadZ: 0,
          hVol: 0, hDist: 0, hPan: 0, hDoppler: 1, hAlt: 0, hPow: 0, boom: 0, ignite: 0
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
    feed(owner, x, y, z, cls, power) {
      let tr = null, free = null, oldest = null;
      for (let i = 0; i < this.tracks.length; i++) {
        const q = this.tracks[i];
        if (q.owner === owner) { tr = q; break; }
        if (!q.owner) { if (!free) free = q; } else if (!oldest || q.seen < oldest.seen) oldest = q;
      }
      if (!tr) {
        tr = free || oldest;
        tr.owner = owner; tr.n = 0; tr.step = CFG.historyStepSec; tr.voice = -1;
        tr.boomDone = false; tr.igniteDone = false; tr.heard = false; tr.dead = false;
      }
      tr.seen = this.frame;
      tr.cls = CFG.classes[cls] ? cls : 'heavy';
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

    // Ракета взорвалась: мотор замолкает, когда до камеры доходит звук взрыва (в замедлении — сразу)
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
      const lag = dist / window.interceptAudioMath.meanSoundKmS(Math.max(0, tr.y[i] / kmToUnits), camKm);
      return tr.t[i] + (instant ? Math.min(CFG.cinematicMaxLagSec, lag * CFG.cinematicLagK) : lag);
    }

    _hear(tr, camera, kmToUnits, camKm, instant, airK) {
      tr.hVol = 0; tr.boom = 0; tr.ignite = 0;
      const c = camera.position, T = this.now, n = tr.n;
      if (tr.dead) {
        let at = tr.deadT;
        if (!instant) {
          const dx = tr.deadX - c.x, dy = tr.deadY - c.y, dz = tr.deadZ - c.z;
          at += Math.sqrt(dx * dx + dy * dy + dz * dz) / kmToUnits / window.interceptAudioMath.meanSoundKmS(Math.max(0, tr.deadY / kmToUnits), camKm);
        }
        if (T >= at) { tr.owner = null; return; } // голос гаснет за ~0,15 с, остаток истории не звучит
      }
      if (!n) return;
      let found = -1, frac = 0, slope = 1;
      let a = this._arrival(tr, 0, c, kmToUnits, camKm, instant);
      const first = a;
      let anyPending = a > T;
      if (instant) {
        // монотонно: слышна самая свежая дошедшая точка
        for (let i = n - 1; i >= 0; i--) {
          if (this._arrival(tr, i, c, kmToUnits, camKm, true) <= T) { found = i; break; }
          anyPending = true;
        }
      } else {
        // первое от старта пересечение: у сверхзвуковой ракеты это ветвь, идущая назад к пусковой
        for (let i = 1; i < n; i++) {
          const b = this._arrival(tr, i, c, kmToUnits, camKm, false);
          if (b > T) anyPending = true;
          if (found < 0 && (a - T) * (b - T) <= 0 && a !== b) {
            found = i - 1;
            frac = (T - a) / (b - a);
            slope = (b - a) / Math.max(1e-3, tr.t[i] - tr.t[i - 1]);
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
      if (dist > CFG.maxDistKm) return;
      const m = camera.matrixWorld.elements;
      tr.hDist = dist;
      tr.hAlt = Math.max(0, y / kmToUnits);
      tr.hPan = du > 1e-9 ? (dx * m[0] + dy * m[1] + dz * m[2]) / du : 0;
      tr.hDoppler = instant ? 1 : clamp(1 / Math.max(0.2, Math.abs(slope)), 0.65, 1.5);
      tr.hPow = tr.p[found];
      const air = airK(tr.hAlt);
      tr.hVol = (tr.hPow * air) / (1 + dist * CFG.distK);
      if (!tr.igniteDone) {
        if (te - tr.t[0] < 0.5) tr.ignite = 1;
        tr.igniteDone = true;
      }
    }

    // airK(altKm) — ослабление по разрежённости воздуха (0 в вакууме)
    end(simDt, camera, kmToUnits, instant, airK) {
      const now = this.ctx.currentTime;
      if (!(simDt > 0)) { this.mute(); return; }
      if (this.muted) { this.muted = false; this.out.gain.cancelScheduledValues(now); this.out.gain.setTargetAtTime(CFG.masterGain, now, 0.02); }
      const camKm = Math.max(0, camera.position.y / kmToUnits);
      const cine = instant && CFG.cinematicInstantAudio;
      const lagOff = window.INTERCEPT_AUDIO_CONFIG && !window.INTERCEPT_AUDIO_CONFIG.speedOfSoundEnabled;
      for (let i = 0; i < this.tracks.length; i++) {
        const tr = this.tracks[i];
        if (tr.owner) this._hear(tr, camera, kmToUnits, camKm, cine || lagOff, airK);
      }
      // свободные голоса — самым громким дорожкам; занятый голос держится за своей ракетой
      for (let i = 0; i < this.voices.length; i++) {
        const v = this.voices[i], tr = v.track;
        if (tr && (!tr.owner || tr.voice !== i || tr.hVol <= 0.002)) { tr.voice = -1; v.track = null; this._quiet(v, now); }
      }
      for (let i = 0; i < this.voices.length; i++) {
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
      for (let i = 0; i < this.voices.length; i++) if (this.voices[i].track) this._drive(this.voices[i], now);
    }

    _drive(v, now) {
      const tr = v.track, k = CFG.classes[tr.cls];
      const to = (p, x, t) => p.setTargetAtTime(x, now, t);
      const coast = tr.hPow < 0.3 ? 1 : 0; // двигатель погас — остаётся свист воздуха
      const r = k.rate * tr.hDoppler;
      const cut = airCutHz(tr.hDist);
      to(v.env.gain, tr.hVol, 0.06);
      to(v.airLP.frequency, cut, 0.08);
      to(v.pan.pan, clamp(tr.hPan, -1, 1), 0.08);
      to(v.echo.gain, tr.hAlt < CFG.echoMaxAltKm ? 1 : 0, 0.2);
      to(v.crackG.gain, k.crackle * (1 - coast), 0.05);
      to(v.crackBP.frequency, k.crackHz * tr.hDoppler, 0.1);
      to(v.crackSrc.playbackRate, r, 0.1);
      to(v.roarG.gain, k.roar * (1 - 0.6 * coast), 0.05);
      to(v.roarBP.frequency, k.roarHz * tr.hDoppler * (coast ? 2.2 : 1), 0.1);
      to(v.roarBP.Q, coast ? 3 : k.roarQ, 0.2);
      to(v.roarSrc.playbackRate, r, 0.1);
      to(v.subG.gain, k.sub * (1 - coast), 0.05);
      to(v.subLP.frequency, k.subHz, 0.1);
      to(v.subSrc.playbackRate, 0.9 * r, 0.1);
      to(v.sizzleG.gain, k.sizzle * clamp(1.35 / (1 + tr.hDist), 0.15, 1), 0.05);
      to(v.sizzleSrc.playbackRate, 1.18 * r, 0.1);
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
      const a = (CFG.ignitionGain * Math.min(1, tr.hVol * 3)) * (tr.cls === 'heavy' ? 1 : 0.7);
      const g = v.thumpG.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(0.0001, now);
      g.linearRampToValueAtTime(a * 0.6, now + 0.02);
      g.exponentialRampToValueAtTime(0.0001, now + 0.6);
      g.setValueAtTime(0, now + 0.62);
    }

    _quiet(v, now) {
      v.env.gain.setTargetAtTime(0, now, 0.08);
      v.echo.gain.setTargetAtTime(0, now, 0.08);
    }

    // пауза: всё гаснет без щелчка (вместе с эхом)
    mute() {
      if (this.muted) return;
      this.muted = true;
      const now = this.ctx.currentTime;
      this.out.gain.cancelScheduledValues(now);
      this.out.gain.setTargetAtTime(0, now, 0.015);
    }

    clear() {
      const now = this.ctx.currentTime;
      this.mute();
      for (let i = 0; i < this.tracks.length; i++) { const tr = this.tracks[i]; tr.owner = null; tr.voice = -1; tr.n = 0; }
      for (let i = 0; i < this.voices.length; i++) {
        const v = this.voices[i];
        v.track = null;
        for (const p of [v.env.gain, v.echo.gain, v.boomG.gain, v.thumpG.gain]) { p.cancelScheduledValues(now); p.setTargetAtTime(0, now, 0.01); }
      }
    }
  }

  window.PLUME_AUDIO_CONFIG = CFG;
  window.PlumeAudio = PlumeAudio;
})();
