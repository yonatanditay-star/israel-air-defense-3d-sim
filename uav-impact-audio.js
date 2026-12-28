// Звук удара БПЛА (Shahed-136) о землю: готовые записи «близко» и «далеко», задержка по скорости звука.
// Файлы загружаются и декодируются один раз при старте. Очередь ударов — в готовом пуле, в кадре ничего не создаётся.
(function () {
  'use strict';

  const CFG = {
    close: ['./audio/uav_impact_close_1.wav?v=2'],
    far: ['./audio/uav_impact_far_1.wav?v=2'],
    soundMs: 343,
    fadeM: [500, 3000],                    // до 500 м — только «близко», дальше 3000 м — только «далеко»
    airHz: [[200, 18000], [1500, 2200], [5000, 500], [9000, 400]], // [дистанция, м; срез фильтра, Гц]
    subHz: 65, subQ: 0.9, subDb: 0, subM: [700, 1000], // подъём баса выключен (0 дБ); был бы полным до 700 м и сходил к 1000 м
    rate: [0.9, 1.05],
    level: 10, refM: 700, hearM: 40000,    // громкость: level / (1 + d / refM), к hearM плавно до нуля
    maxVoices: 14, poolSize: 128,
    engineCutSec: 0.015,                   // за сколько обрывается мотор
    engineHold: false                      // true — мотор слышен, пока звук удара летит к камере; false — смолкает в миг удара
  };

  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  // Срез фильтра: между опорными дистанциями частота меняется плавно (по логарифму)
  function airCutoffHz(m) {
    const P = CFG.airHz;
    if (m <= P[0][0]) return P[0][1];
    for (let i = 1; i < P.length; i++) {
      if (m > P[i][0]) continue;
      const k = Math.log(m / P[i - 1][0]) / Math.log(P[i][0] / P[i - 1][0]);
      return P[i - 1][1] * Math.pow(P[i][1] / P[i - 1][1], k);
    }
    return P[P.length - 1][1];
  }
  // Доля «далеко», 0…1. Громкости слоёв — косинус и синус: в середине перехода нет провала
  const farShare = (m) => clamp((m - CFG.fadeM[0]) / (CFG.fadeM[1] - CFG.fadeM[0]), 0, 1);
  const loudness = (m) => (CFG.level / (1 + m / CFG.refM)) * clamp((CFG.hearM - m) / (CFG.hearM * 0.25), 0, 1);
  const subBoostDb = (m) => CFG.subDb * clamp((CFG.subM[1] - m) / (CFG.subM[1] - CFG.subM[0]), 0, 1);

  class UavImpactAudio {
    constructor() {
      this.pool = [];
      for (let i = 0; i < CFG.poolSize; i++) this.pool.push({ on: false, x: 0, y: 0, z: 0, left: 0 });
      this.close = { buffers: [], last: -1 };
      this.far = { buffers: [], last: -1 };
      this.voices = [];
      this.ctx = null;
      this.bus = null;
      this.paused = false;
      this.ready = Promise.resolve(window.PVO_MAP_READY).then(() => this._load()); // записи весят мегабайты: сначала карта, потом звук
    }

    // Декодирование не требует включённого звука, поэтому идёт сразу при старте игры
    _load() {
      const Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (!Off || typeof fetch !== 'function') return Promise.resolve();
      const dec = new Off(2, 1, 48000);
      const one = (bank, url) => fetch(url)
        .then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
        .then((ab) => new Promise((res, rej) => dec.decodeAudioData(ab, res, rej)))
        .then((buf) => { bank.buffers.push(buf); })
        .catch(() => {}); // нет файла — играет прежний процедурный звук
      return Promise.all(CFG.close.map((u) => one(this.close, u)).concat(CFG.far.map((u) => one(this.far, u))));
    }

    attach(ctx, out) {
      if (this.ctx === ctx) return;
      this.ctx = ctx;
      this.bus = ctx.createGain(); // пауза гасит и хвосты
      this.bus.connect(out);
    }

    // Удар в точке (единицы сцены); distM — дистанция до камеры в этот момент
    emit(x, y, z, distM) {
      const left = distM / CFG.soundMs;
      let e = null;
      for (let i = 0; i < this.pool.length; i++) if (!this.pool[i].on) { e = this.pool[i]; break; }
      if (!e) { // пул занят: уступает самый дальний удар
        e = this.pool[0];
        for (let i = 1; i < this.pool.length; i++) if (this.pool[i].left > e.left) e = this.pool[i];
        if (e.left <= left) return;
      }
      e.on = true; e.x = x; e.y = y; e.z = z; e.left = left; e.age = 0; e.prev = -1; e.now = false;
    }

    // Как у перехватов: фронт волны растёт от simDt и догоняет камеру там, где она сейчас (полетели к взрыву — услышите раньше,
    // отлетели — позже). instant — замедленная съёмка: удар сразу. distOf(удар) — метры до камеры. Пауза фронт держит
    update(simDt, arrive, distOf, instant) {
      if (!(simDt > 0)) return;
      for (let i = 0; i < this.pool.length; i++) {
        const e = this.pool[i];
        if (!e.on) continue;
        e.age += simDt;
        e.left -= simDt;
        if (!distOf) { if (e.left <= 0) { e.on = false; arrive(e); } continue; }
        const d = distOf(e), r = e.age * CFG.soundMs, first = e.prev < 0;
        const jumped = !first && Math.abs(d - e.prev) > 8000;
        e.prev = d;
        if (first) e.now = !!instant;
        e.left = Math.max(0, d - r) / CFG.soundMs;
        if (jumped && r - d > 8000) { e.on = false; continue; } // склейка камеры за уже прошедший фронт
        if (!e.now && r < d) { if (e.age > 600) e.on = false; continue; }
        e.on = false;
        arrive(e);
      }
    }

    setPaused(p) {
      if (p === this.paused || !this.bus) return;
      this.paused = p;
      this.bus.gain.setTargetAtTime(p ? 0 : 1, this.ctx.currentTime, 0.02);
    }

    _pick(bank) { // случайно, но не тот же файл дважды подряд
      const n = bank.buffers.length;
      let i = Math.floor(Math.random() * n);
      if (n > 1 && i === bank.last) i = (i + 1 + Math.floor(Math.random() * (n - 1))) % n;
      bank.last = i;
      return bank.buffers[i];
    }

    // false — нужной записи нет, пусть звучит прежний звук
    play(distM, pan = 0) {
      const ctx = this.ctx, w = farShare(distM);
      if (!ctx || (w < 1 && !this.close.buffers.length) || (w > 0 && !this.far.buffers.length)) return false;
      const amp = loudness(distM), now = ctx.currentTime + CFG.engineCutSec; // мотор успевает оборваться
      if (amp < 0.004) return true;
      let n = 0;
      for (let i = 0; i < this.voices.length; i++) if (this.voices[i].end > now) this.voices[n++] = this.voices[i];
      this.voices.length = n;
      if (n >= CFG.maxVoices) { // все заняты: уступает самый тихий сейчас (громкость × остаток записи)
        let low = Infinity, q = -1;
        for (let i = 0; i < n; i++) {
          const v = this.voices[i], a = v.amp * Math.min(1, (v.end - now) / v.len);
          if (a < low) { low = a; q = i; }
        }
        if (low > amp) return true;
        this._stop(this.voices[q]);
        this.voices.splice(q, 1);
      }
      const rate = CFG.rate[0] + Math.random() * (CFG.rate[1] - CFG.rate[0]);
      const sub = ctx.createBiquadFilter();
      sub.type = 'peaking'; sub.frequency.value = CFG.subHz; sub.Q.value = CFG.subQ; sub.gain.value = subBoostDb(distM);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.Q.value = 0.5; lp.frequency.value = airCutoffHz(distM);
      const gain = ctx.createGain();
      gain.gain.value = amp;
      const panner = ctx.createStereoPanner();
      panner.pan.value = clamp(pan, -1, 1);
      sub.connect(lp).connect(gain).connect(panner).connect(this.bus);
      const v = { sources: [], gain, panner, amp, len: 0, end: 0 };
      if (w < 1) this._layer(v, this._pick(this.close), Math.cos(w * Math.PI / 2), rate, sub, now);
      if (w > 0) this._layer(v, this._pick(this.far), Math.sin(w * Math.PI / 2), rate, sub, now);
      v.end = now + v.len;
      this.voices.push(v);
      return true;
    }

    _layer(v, buf, k, rate, dest, now) {
      const src = this.ctx.createBufferSource(), g = this.ctx.createGain(), sec = buf.duration / rate;
      src.buffer = buf; src.playbackRate.value = rate;
      g.gain.value = k;
      src.connect(g).connect(dest);
      if (sec > v.len) {
        v.len = sec;
        src.onended = () => v.panner.disconnect();
        if (v.sources.length) v.sources[0].onended = null;
      }
      src.start(now);
      v.sources.push(src);
    }

    _stop(v) { // глушение за ~30 мс, без щелчка
      const now = this.ctx.currentTime;
      v.gain.gain.setTargetAtTime(0, now, 0.008);
      for (const s of v.sources) { try { s.stop(now + 0.04); } catch (_) {} }
    }

    clear() {
      for (let i = 0; i < this.pool.length; i++) this.pool[i].on = false;
      for (let i = 0; i < this.voices.length; i++) this._stop(this.voices[i]);
      this.voices.length = 0;
    }
  }

  window.UAV_IMPACT_AUDIO_CONFIG = CFG;
  window.UavImpactAudio = UavImpactAudio;
  window.uavImpactAudioMath = { airCutoffHz, farShare, loudness, subBoostDb };
})();
