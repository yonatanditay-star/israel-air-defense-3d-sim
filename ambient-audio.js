// Атмосфера: процедурный шум ветра и высоты. Записей нет: один буфер розового шума и два слоя фильтров.
// Выход идёт в общий выход после точки, где слушаем остальные звуки (для приглушения), поэтому
// «Громкость» и «Без звука» действуют и на ветер. Таймеров нет, в кадре ничего не создаётся.
(function () {
  const CFG = {
    loopSec: 11, fadeSec: 1.5,
    level: 0.9, // общий уровень при ползунке 100 %
    // высота камеры, км: общий уровень, гул (слой А), ветер (слой Б), срез гула и центр ветра, Гц
    altKm: [0, 0.3, 2, 5, 15, 25, 35, 50],
    gain: [0.45, 0.5, 0.85, 1, 1, 0.65, 0.3, 0],
    air: [0.35, 0.45, 0.85, 1, 1, 0.9, 0.8, 0.6],
    wind: [0.6, 0.65, 0.9, 1, 0.9, 0.6, 0.45, 0.3],
    airHz: [130, 160, 260, 320, 280, 200, 160, 120],
    windHz: [850, 820, 700, 620, 560, 480, 440, 400],
    windQ: 0.9,
    duck: 0.48, // просадка под громкими звуками (примерно -5,7 дБ)
    duckFrom: 0.012, duckFull: 0.09, // RMS остальных звуков: начало и полная просадка
    duckRelease: 0.6 // спад огибающей, 1/с
  };

  const read = (key, fallback) => {
    try { const v = localStorage.getItem(key); return v === null ? fallback : v; } catch (e) { return fallback; }
  };
  const vol = Number(read('pvoAmbienceVolume', '38'));
  const settings = {
    on: read('pvoAmbienceOn', '1') !== '0',
    volume: vol >= 0 && vol <= 100 ? vol : 38,
    setOn(v) {
      this.on = !!v;
      try { localStorage.setItem('pvoAmbienceOn', this.on ? '1' : '0'); } catch (e) {}
    },
    setVolume(v) {
      v = Number(v);
      if (!(v >= 0 && v <= 100)) return;
      this.volume = v;
      try { localStorage.setItem('pvoAmbienceVolume', String(v)); } catch (e) {}
    }
  };

  class AmbientAudio {
    // destination — куда играть, tap — общий вход остальных звуков (по нему приглушаемся)
    constructor(ctx, destination, tap) {
      this.ctx = ctx;
      const buf = this._noise();
      const node = () => ctx.createGain();

      this.duckGain = node();
      this.duckGain.connect(destination);
      this.bus = node(); // ambienceBus
      this.bus.gain.value = 0;
      this.bus.connect(this.duckGain);

      this.airFilter = ctx.createBiquadFilter();
      this.airFilter.type = 'lowpass';
      this.airFilter.frequency.value = 160;
      this.windFilter = ctx.createBiquadFilter();
      this.windFilter.type = 'bandpass';
      this.windFilter.frequency.value = 800;
      this.windFilter.Q.value = CFG.windQ;
      this.airGain = node();
      this.windGain = node();
      this.airGain.gain.value = 0.4;
      this.windGain.gain.value = 0.6;
      const airSwell = node(), windSwell = node();

      // слои читают один буфер с разной скоростью и смещением, поэтому общий повтор не слышен
      this.sources = [ctx.createBufferSource(), ctx.createBufferSource()];
      this.sources.forEach((s) => { s.buffer = buf; s.loop = true; });
      this.sources[1].playbackRate.value = 0.93;
      this.sources[0].connect(this.airFilter).connect(this.airGain).connect(airSwell).connect(this.bus);
      this.sources[1].connect(this.windFilter).connect(this.windGain).connect(windSwell).connect(this.bus);

      // очень медленные колебания: порывы и «дыхание»
      this.lfos = [0.067, 0.113].map((hz) => {
        const o = ctx.createOscillator();
        o.frequency.value = hz;
        o.start();
        return o;
      });
      const mod = (lfo, depth, param) => {
        const g = node();
        g.gain.value = depth;
        lfo.connect(g).connect(param);
      };
      mod(this.lfos[0], 130, this.windFilter.frequency);
      mod(this.lfos[0], 0.22, windSwell.gain);
      mod(this.lfos[1], 35, this.airFilter.frequency);
      mod(this.lfos[1], 0.14, airSwell.gain);

      this.sources[0].start();
      this.sources[1].start(0, CFG.loopSec * 0.43);

      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.samples = new Float32Array(this.analyser.fftSize);
      tap.connect(this.analyser);

      this.params = [this.bus.gain, this.duckGain.gain, this.airGain.gain, this.windGain.gain, this.airFilter.frequency, this.windFilter.frequency];
      this.last = new Float64Array(this.params.length).fill(-1);
      this.env = 0;
      this.muffle = 0;
      this.motion = 0;
      this.altKm = 0;
      this.px = this.py = this.pz = NaN;
    }

    // розовый шум, конец плавно перетекает в начало (равная мощность)
    _noise() {
      const sr = this.ctx.sampleRate;
      const n = Math.floor(sr * CFG.loopSec), f = Math.floor(sr * CFG.fadeSec);
      const buf = this.ctx.createBuffer(2, n, sr);
      const raw = new Float32Array(n + f);
      for (let ch = 0; ch < 2; ch++) {
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (let i = 0; i < n + f; i++) {
          const w = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + w * 0.0555179;
          b1 = 0.99332 * b1 + w * 0.0750759;
          b2 = 0.969 * b2 + w * 0.153852;
          b3 = 0.8665 * b3 + w * 0.3104856;
          b4 = 0.55 * b4 + w * 0.5329522;
          b5 = -0.7616 * b5 - w * 0.016898;
          raw[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
          b6 = w * 0.115926;
        }
        const d = buf.getChannelData(ch);
        d.set(raw.subarray(0, n));
        for (let i = 0; i < f; i++) {
          const k = (i / f) * Math.PI * 0.5;
          d[i] = raw[i] * Math.sin(k) + raw[n + i] * Math.cos(k);
        }
      }
      return buf;
    }

    _set(i, value, tc, now) {
      if (!Number.isFinite(value) || Math.abs(value - this.last[i]) <= Math.abs(value) * 0.004 + 0.0005) return;
      this.last[i] = value;
      this.params[i].setTargetAtTime(value, now, tc);
    }

    _curve(table, km) {
      const a = CFG.altKm;
      let i = 1;
      while (i < a.length - 1 && km > a[i]) i++;
      let t = Math.max(0, Math.min(1, (km - a[i - 1]) / (a[i] - a[i - 1])));
      t = t * t * (3 - 2 * t);
      return table[i - 1] + (table[i] - table[i - 1]) * t;
    }

    // dt — реальное время кадра, scale — темп симуляции (simDt / dt), pos — камера (1 ед. = 1 / kmToUnits км)
    update(dt, scale, pos, kmToUnits, soundEnabled) {
      if (this.ctx.state !== 'running' || !(dt > 0)) return;
      const now = this.ctx.currentTime;
      const km = Math.max(0, pos.y / kmToUnits);
      this.altKm = Number.isFinite(km) ? km : this.altKm;

      // быстрый перелёт или зум слегка приоткрывает ветер
      let m = 0;
      if (this.px === this.px) {
        const moved = Math.hypot(pos.x - this.px, pos.y - this.py, pos.z - this.pz);
        if (Number.isFinite(moved)) m = Math.min(1, moved / dt / (Math.abs(pos.y) + 2));
      }
      this.px = pos.x;
      this.py = pos.y;
      this.pz = pos.z;
      this.motion += (m - this.motion) * Math.min(1, dt * 2.5);

      // замедление и пауза приглушают
      const slow = scale >= 0 && scale < 0.99 ? Math.min(1, (1 - scale) * 1.25) : 0;
      this.muffle += (slow - this.muffle) * Math.min(1, dt * 3);

      // громкость остальных звуков: быстро вверх, медленно вниз
      this.analyser.getFloatTimeDomainData(this.samples);
      let sum = 0;
      for (let i = 0; i < this.samples.length; i++) sum += this.samples[i] * this.samples[i];
      let level = (Math.sqrt(sum / this.samples.length) - CFG.duckFrom) / (CFG.duckFull - CFG.duckFrom);
      level = level > 0 ? Math.min(1, level) : 0;
      this.env = level > this.env ? level : Math.max(level, this.env - dt * CFG.duckRelease);

      const on = settings.on && soundEnabled ? 1 : 0;
      const v = settings.volume / 100;
      const h = this.altKm, mf = this.muffle, open = 1 + 0.3 * this.motion;
      this._set(0, on * v * Math.sqrt(v) * CFG.level * this._curve(CFG.gain, h), 0.25, now);
      this._set(1, 1 - CFG.duck * this.env, this.env > 1 - this.last[1] ? 0.05 : 0.5, now);
      this._set(2, this._curve(CFG.air, h) * (1 - 0.15 * mf), 0.3, now);
      this._set(3, this._curve(CFG.wind, h) * (1 - 0.45 * mf), 0.3, now);
      this._set(4, this._curve(CFG.airHz, h) * (1 - 0.5 * mf), 0.3, now);
      this._set(5, this._curve(CFG.windHz, h) * (1 - 0.45 * mf) * open, 0.3, now);
    }

    // сброс сцены: граф и источники остаются, состояния возвращаются в исходные
    reset() {
      this.env = 0;
      this.muffle = 0;
      this.motion = 0;
      this.px = this.py = this.pz = NaN;
      this.last.fill(-1);
      const now = this.ctx.currentTime;
      this.duckGain.gain.cancelScheduledValues(now);
      this.duckGain.gain.setTargetAtTime(1, now, 0.3);
    }

    status() {
      return {
        on: settings.on,
        volume: settings.volume,
        altKm: +this.altKm.toFixed(2),
        busGain: +this.bus.gain.value.toFixed(3),
        duckGain: +this.duckGain.gain.value.toFixed(3),
        airHz: Math.round(this.airFilter.frequency.value),
        windHz: Math.round(this.windFilter.frequency.value),
        muffle: +this.muffle.toFixed(2),
        sources: this.sources.length
      };
    }
  }

  window.AMBIENT_AUDIO_CONFIG = CFG;
  window.AmbientSettings = settings;
  window.AmbientAudio = AmbientAudio;
})();
