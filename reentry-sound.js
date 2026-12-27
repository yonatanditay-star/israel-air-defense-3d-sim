// Звук входа боеголовки в атмосферу: рёв горящего болида. Полностью синтезирован в браузере, чужих записей нет.
// Слои: глубокий гул, рваный рёв горения, треск, нарастающее шипение и мягкий свист из шума (без чистых тонов).
(function () {
  const clamp01 = (x) => Math.max(0, Math.min(1, x));

  // Шумовые заготовки. Функция самодостаточна: её же код выполняет фоновый поток, поэтому кадры не дёргаются
  function makeNoise(sr, done) {
    // Зацикленный шумовой буфер: конец плавно перетекает в начало, стыка не слышно
    function loop(sec, fill) {
      const n = Math.floor(sec * sr);
      const f = Math.floor(0.35 * sr);
      const raw = new Float32Array(n + f);
      fill(raw, sr);
      const out = new Float32Array(n);
      let peak = 1e-6;
      for (let i = 0; i < n; i++) {
        const k = i < f ? i / f : 1;
        out[i] = raw[i] * Math.sqrt(k) + (i < f ? raw[n + i] * Math.sqrt(1 - k) : 0);
        peak = Math.max(peak, Math.abs(out[i]));
      }
      for (let i = 0; i < n; i++) out[i] *= 0.95 / peak;
      return out;
    }
    // Порывы: медленный случайный ход громкости вокруг единицы
    function gust(sr, hz, depth) {
      const step = Math.max(1, Math.floor(sr / hz));
      let a = 1;
      let b = 1;
      let i = 0;
      return () => {
        if (i++ % step === 0) {
          a = b;
          b = 1 + (Math.random() * 2 - 1) * depth;
        }
        const k = ((i - 1) % step) / step;
        return a + (b - a) * k * k * (3 - 2 * k);
      };
    }
    const rumble = (d, sr) => {
      let s = 0;
      const g = gust(sr, 3.1, 0.45);
      for (let i = 0; i < d.length; i++) {
        s = s * 0.9965 + (Math.random() * 2 - 1) * 0.06;
        d[i] = s * g();
      }
    };
    const roar = (d, sr) => {
      let b0 = 0, b1 = 0, b2 = 0;
      const slow = gust(sr, 2.3, 0.4);
      const mid = gust(sr, 11, 0.45);
      const fast = gust(sr, 43, 0.35);
      for (let i = 0; i < d.length; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99765 * b0 + w * 0.099046;
        b1 = 0.963 * b1 + w * 0.2965164;
        b2 = 0.57 * b2 + w * 1.0526913;
        d[i] = (b0 + b1 + b2 + w * 0.1848) * slow() * mid() * fast();
      }
    };
    // Треск: редкие глухие хлопки и частая мелочь, каждый со своим тембром и длиной
    const crackle = (d, sr) => {
      const total = Math.floor((d.length / sr) * 34);
      for (let c = 0; c < total; c++) {
        const big = Math.random() < 0.13;
        const at = Math.floor(Math.random() * d.length);
        const len = Math.floor(sr * (big ? 0.03 + Math.random() * 0.06 : 0.003 + Math.random() * 0.014));
        const amp = big ? 0.5 + Math.random() * 0.5 : 0.08 + Math.pow(Math.random(), 2.5) * 0.5;
        const smooth = big ? 0.82 + Math.random() * 0.12 : 0.15 + Math.random() * 0.5;
        let s = 0;
        for (let i = 0; i < len && at + i < d.length; i++) {
          s = s * smooth + (Math.random() * 2 - 1) * (1 - smooth) * 2.2;
          d[at + i] += s * amp * Math.min(1, i / 12) * Math.exp((-5 * i) / len);
        }
      }
    };
    const hiss = (d, sr) => {
      const g = gust(sr, 7, 0.3);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * g();
    };

    // Длины разные и не кратные друг другу: общий рисунок не повторяется минутами
    done('rumble', loop(7.3, rumble));
    done('roar', loop(9.1, roar));
    done('crackle', loop(11.7, crackle));
    done('hiss', loop(5.3, hiss));
    done('whistle', loop(6.1, hiss));
  }

  // Запаздывание по скорости звука для протяжных звуков (рёв, свист, мотор): помнит путь источника и отвечает,
  // откуда долетел звук, который камера слышит сейчас. Сверхзвуковой источник до прихода конуса Маха молчит сам собой
  class SoundTrail {
    constructor(owner, keepSec = 30) { this.owner = owner; this.keep = keepSec; this.step = Math.max(0.05, keepSec / 400); this.p = []; this.live = null; this.on = true; }
    push(sec, x, y, z, speed, extra = 0) {
      const p = this.p, n = p.length;
      this.live = { sec, x, y, z, speed, extra };
      if (n > 1 && sec - p[n - 2].sec < this.step) p[n - 1] = this.live; else p.push(this.live);
      if (p.length > 40 && sec - p[20].sec > this.keep) p.splice(0, 20);
    }
    // cam — камера, now — часы симуляции; null — звук ещё не дошёл или уже отзвучал. this.over — больше ничего не придёт
    hear(cam, now, unit) {
      const mean = window.interceptAudioMath.meanSoundKmS, h = Math.max(0, cam.y / unit), p = this.p;
      const at = (q) => q.sec + Math.hypot(q.x - cam.x, q.y - cam.y, q.z - cam.z) / unit / mean(Math.max(0, q.y / unit), h);
      let i = p.length - 1;
      if (i < 0) return null;
      let b = at(p[i]);
      if (b <= now) { this.over = !this.on; return this.on ? p[i] : null; }
      for (i--; i >= 0; i--) {
        const a = at(p[i]);
        if (a <= now) {
          const q = p[i], r = p[i + 1], k = (now - a) / (b - a), m = (n) => q[n] + (r[n] - q[n]) * k;
          return { sec: m('sec'), x: m('x'), y: m('y'), z: m('z'), speed: m('speed'), extra: m('extra') };
        }
        b = a;
      }
      return null;
    }
  }
  window.SoundTrail = SoundTrail;

  class ReentrySound {
    constructor(ctx, destination, inBackground = true) {
      this.ctx = ctx;
      const node = (type, freq, q) => {
        const f = ctx.createBiquadFilter();
        f.type = type;
        f.frequency.value = freq;
        f.Q.value = q;
        return f;
      };
      this.out = ctx.createGain();
      this.out.gain.value = 0;
      // Воздух глушит верх с расстоянием: издалека остаётся гул
      this.air = node('lowpass', 9000, 0.3);
      const press = ctx.createDynamicsCompressor();
      press.threshold.value = -14;
      press.ratio.value = 3.5;
      press.attack.value = 0.004;
      press.release.value = 0.16;
      this.air.connect(press);
      press.connect(this.out);
      this.out.connect(destination);

      const layer = (...filters) => {
        const gain = ctx.createGain();
        gain.gain.value = 0;
        const src = ctx.createBufferSource();
        src.loop = true;
        let last = src;
        for (const f of [...filters, gain]) {
          last.connect(f);
          last = f;
        }
        gain.connect(this.air);
        return { src, gain, f: filters[0], f2: filters[1] };
      };
      this.rumble = layer(node('lowpass', 90, 0.5), node('highpass', 24, 0.5));
      this.roar = layer(node('bandpass', 260, 0.45), node('lowpass', 2600, 0.3));
      this.crackle = layer(node('highpass', 180, 0.3));
      this.hiss = layer(node('bandpass', 1800, 0.55), node('highpass', 700, 0.3));
      this.whistle = layer(node('bandpass', 620, 5), node('bandpass', 620, 3));

      // Заготовка готова — слой зазвучал. До входа в атмосферу проходят минуты, ждать не приходится
      const ready = (name, data) => {
        const buf = ctx.createBuffer(1, data.length, ctx.sampleRate);
        buf.copyToChannel(data, 0);
        this[name].src.buffer = buf;
        this[name].src.start();
      };
      if (!inBackground) {
        makeNoise(ctx.sampleRate, ready);
        return;
      }
      try {
        const code = `${makeNoise};makeNoise(${ctx.sampleRate},(n,d)=>postMessage([n,d],[d.buffer]));close();`;
        const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
        const w = new Worker(url);
        w.onmessage = (e) => ready(e.data[0], e.data[1]);
        w.onerror = () => makeNoise(ctx.sampleRate, (n, d) => !this[n].src.buffer && ready(n, d));
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      } catch (err) {
        makeNoise(ctx.sampleRate, ready);
      }
    }

    // Сила рёва 0…1 по скоростному напору: 3 кПа едва слышно, 3 МПа — в полную силу
    static strength(altKm, speedKmS) {
      const ms = speedKmS * 1000;
      const q = 0.5 * 1.225 * Math.exp(-Math.max(0, altKm) / 8.5) * ms * ms;
      return clamp01(Math.log10(Math.max(1, q / 3000)) / 3);
    }

    // volume — громкость с учётом расстояния, k — сила рёва, near — близость 0…1
    set(volume, k, near, speedKmS) {
      const now = this.ctx.currentTime;
      const to = (p, v, t = 0.12) => p.setTargetAtTime(v, now, t);
      const pitch = 0.75 + 0.25 * clamp01(speedKmS / 4);
      to(this.out.gain, volume, 0.08);
      to(this.air.frequency, 500 + 9500 * Math.pow(near, 1.6));
      to(this.rumble.gain.gain, 0.42 * (0.5 + 0.5 * k));
      to(this.rumble.f.frequency, (70 + 60 * k) * pitch);
      to(this.roar.gain.gain, 3.4 * Math.pow(k, 0.7));
      to(this.roar.f.frequency, (210 + 330 * k) * pitch);
      to(this.roar.src.playbackRate, 0.8 + 0.35 * k * pitch, 0.3);
      to(this.crackle.gain.gain, 1.15 * k);
      to(this.hiss.gain.gain, 0.42 * k * k);
      to(this.hiss.f.frequency, (1300 + 2300 * k) * pitch);
      to(this.whistle.gain.gain, 1.5 * k * k);
      to(this.whistle.f.frequency, (480 + 720 * k) * pitch, 0.25);
      to(this.whistle.f2.frequency, (480 + 720 * k) * pitch, 0.25);
    }
    silence(t = 0.15) {
      this.out.gain.setTargetAtTime(0, this.ctx.currentTime, t);
    }
  }
  window.ReentrySound = ReentrySound;
})();
