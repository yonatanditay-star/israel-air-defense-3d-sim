// Звук удара пустой ступени о землю: записи взрывов, которые уже есть в игре, но без «тротила».
// Убраны резкий хлопок детонации в первые сотые доли секунды, басовая волна давления; остаются толчок и ровный шум поднятой пыли. Отдельных падающих кусков нет: они звучали дробью.
// Собирается один раз, при загрузке. Очередь ударов и задержка по скорости звука — как в ballistic-impact-audio.js.
(function () {
  'use strict';
  const CFG = {
    blast: './audio/ballistic_impact_close.wav', // взрыв боеголовки этой же ракеты: тембр
    hits: ['./audio/grad_impact_4a.wav', './audio/grad_impact_4c.wav', './audio/grad_impact_6.wav'], // короткие попадания в грунт: рисунок
    body: 0.8,                              // доля взрыва боеголовки относительно короткого попадания
    crackSec: 0.09, crackHz: 1100, crack: 0.22, // хлопок детонации: сколько длится, выше какой частоты и что от него остаётся
    waveHz: 85, wave: 0.35,                 // басовая волна давления: ниже какой частоты и что от неё остаётся
    // целая ступень и обломок: длина и спад толчка, с; dust — пыль [доля, когда на пике, спад]
    big: { len: 4.6, decay: 0.38, dust: [0.5, 0.5, 1.1] },
    small: { len: 2, decay: 0.18, dust: [0.42, 0.24, 0.46] },
    airHz: [[200, 18000], [1500, 2200], [5000, 500], [9000, 400]], // [дистанция, м; срез фильтра, Гц] — как у остальных взрывов
    // Удар около 1 т на 200 м/с слабее любого взрыва в игре: боеголовка 32, крылатая 12, БПЛА 10. По энергии вышло бы 2,2, для слышимости поднято
    level: 2.8, refM: 900, hearM: 9000,
    maxVoices: 5
  };
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  function airHz(m) {
    const P = CFG.airHz;
    if (m <= P[0][0]) return P[0][1];
    for (let i = 1; i < P.length; i++) if (m <= P[i][0]) {
      const k = Math.log(m / P[i - 1][0]) / Math.log(P[i][0] / P[i - 1][0]);
      return P[i - 1][1] * Math.pow(P[i][1] / P[i - 1][1], k);
    }
    return P[P.length - 1][1];
  }

  // hit — короткое попадание, blast — взрыв боеголовки с места from (с)
  function build(hit, blast, from, rate, K) {
    const n = Math.floor(rate * K.len), pole = (hz) => 1 - Math.exp((-6.2832 * hz) / rate);
    const kc = pole(CFG.crackHz), kw = pole(CFG.waveHz);
    // Снимает хлопок и волну давления, остальную полосу не трогает
    const calm = (x, at) => {
      const y = new Float32Array(n);
      let a = 0, b = 0, w = 0, u = 0;
      for (let i = 0; i < n; i++) {
        const v = x[at + i] || 0, t = i / rate, q = clamp(t / CFG.crackSec, 0, 1);
        a += (v - a) * kc; b += (a - b) * kc;
        w += (b - w) * kw; u += (w - u) * kw;
        y[i] = b - u * (1 - CFG.wave) + (v - b) * (CFG.crack + (1 - CFG.crack) * q * q * (3 - 2 * q));
      }
      return y;
    };
    const h = calm(hit, 0), m = calm(blast, Math.floor(from * rate)), out = new Float32Array(n);
    for (let i = 0; i < n; i++) m[i] *= 0.7 * Math.exp(-i / rate / (K.decay * 0.28)) + 0.3 * Math.exp(-i / rate / (K.decay * 0.75));
    const rms = (x) => { let s = 1e-12; const e = Math.floor(rate * 0.25); for (let i = 0; i < e; i++) s += x[i] * x[i]; return Math.sqrt(s / e); };
    const km = (CFG.body * rms(h)) / rms(m);
    const peak = (x) => { let p = 1e-6; for (const v of x) p = Math.max(p, Math.abs(v)); return p; };
    for (let i = 0; i < n; i++) out[i] = (h[i] * Math.exp(-i / rate / K.decay) + m[i] * km) * Math.min(1, i / rate / 0.006);
    const p0 = peak(out);
    // Пыль: ровная часть записи взрыва, из неё взята середина полосы; нарастает вместе с облаком и медленно оседает
    const [dk, dt, dd] = K.dust, kl = pole(260), kt = pole(1900), dust = new Float32Array(n), d0 = Math.floor((from + 1.1) * rate);
    for (let i = 0, a = 0, b = 0, c = 0, e = 0; i < n; i++) {
      const x = blast[d0 + (i % (blast.length - d0 - 1))];
      a += (x - a) * kl; b += (x - a - b) * kt; c += (b - c) * kt; e += (c - e) * kl * 0.4;
      dust[i] = c - e;
    }
    // Выравнивание: собственные всплески записи убраны, громкость ведёт только огибающая
    const sum = new Float64Array(n + 1), half = Math.floor(rate * 0.03);
    for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + dust[i] * dust[i];
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - half), b = Math.min(n, i + half), t = i / rate, r = Math.min(1, t / dt);
      dust[i] *= (r * r * (3 - 2 * r) * Math.exp(-Math.max(0, t - dt) / dd)) / Math.sqrt((sum[b] - sum[a]) / (b - a) + 1e-9);
    }
    const kd = (dk * p0) / peak(dust);
    let max = 1e-6;
    for (let i = 0; i < n; i++) {
      out[i] = (out[i] + dust[i] * kd) * clamp((n - i) / (n * 0.3), 0, 1);
      max = Math.max(max, Math.abs(out[i]));
    }
    for (let i = 0; i < n; i++) out[i] *= 0.95 / max;
    return out;
  }

  class StageImpactAudio extends window.BallisticImpactAudio {
    _load() {
      this.waves = null;
      this.sets = null;
      const Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (!Off || typeof fetch !== 'function') return Promise.resolve();
      const dec = new Off(2, 1, 48000);
      return Promise.all([CFG.blast, ...CFG.hits].map((u) => fetch(u).then((r) => r.arrayBuffer()).then((ab) => dec.decodeAudioData(ab)))).then((R) => {
        const [blast, ...hits] = R.map((b) => b.getChannelData(0)), of = (K, at) => hits.map((c, i) => build(c, blast, at + i * 1.3, 48000, K));
        this.waves = [of(CFG.big, 0.3), of(CFG.small, 4.4)];
      }).catch(() => {});
    }
    _set(ctx, small) {
      if (!this.sets && this.waves) this.sets = this.waves.map((g) => g.map((d) => { const b = ctx.createBuffer(1, d.length, 48000); b.copyToChannel(d, 0); return b; }));
      return this.sets && this.sets[small ? 1 : 0];
    }
    // loud — сила удара: 1 — целая ступень, меньше — обломок
    emit(x, y, z, distM, loud = 1) {
      super.emit(x, y, z, distM);
      for (const e of this.pool) if (e.on && e.age === 0 && e.x === x && e.z === z) e.loud = loud;
    }
    play(distM, pan = 0, loud = 1) {
      const ctx = this.ctx;
      const set = ctx && this._set(ctx, loud < 1);
      if (!set) return false;
      const amp = (CFG.level / (1 + distM / CFG.refM)) * clamp((CFG.hearM - distM) / (CFG.hearM * 0.25), 0, 1) * loud, now = ctx.currentTime + 0.01;
      if (amp < 0.004) return true;
      this.voices = this.voices.filter((v) => v.end > now);
      if (this.voices.length >= CFG.maxVoices) this._stop(this.voices.shift());
      const rate = (0.94 + 0.12 * Math.random()) * (loud < 1 ? 1.12 : 1);
      const lp = ctx.createBiquadFilter(), gain = ctx.createGain(), panner = ctx.createStereoPanner();
      lp.type = 'lowpass'; lp.Q.value = 0.5; lp.frequency.value = airHz(distM);
      gain.gain.value = amp;
      panner.pan.value = clamp(pan, -1, 1);
      lp.connect(gain).connect(panner).connect(this.bus);
      const v = { sources: [], gain, panner, amp, len: 0, end: 0 };
      this._layer(v, set[Math.floor(Math.random() * set.length)], 1, rate, lp, now);
      v.end = now + v.len;
      this.voices.push(v);
      return true;
    }
  }
  window.STAGE_IMPACT_AUDIO_CONFIG = CFG;
  window.StageImpactAudio = StageImpactAudio;
})();
