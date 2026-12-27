/*
 * Звук мотора «Шахеда-136»: четырёхцилиндровый двухтактный МД-550 с толкающим двухлопастным винтом.
 *
 * Прежний звук — два ровных генератора — был похож на жужжание мухи: у него нет отдельных вспышек в цилиндрах.
 * Здесь петля собрана из самих вспышек: каждая чуть отличается силой и моментом, у левого и правого выхлопа свой
 * тембр, поверх идут шум струи, рубленый винтом воздух и лёгкий металлический стук. Всё считается один раз в коде,
 * без файлов, маленькими порциями, чтобы не было рывка. Дальше в реальном времени: высота тона от движения (эффект
 * Доплера), глухота с расстоянием, отражение от земли и колебание громкости в воздухе.
 */
(function () {
  const TAU = Math.PI * 2, C_KMS = 0.34, clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const CFG = (window.UAV_ENGINE_AUDIO_CONFIG = {
    variant: 'A',
    loopSec: 6,
    level: 1, // множитель к прежней громкости
    variants: {
      // Ровный полётный режим
      A: { rpm: 5500, uneven: 0.16, jitter: 0.02, bank: 0.5, wander: 0.007, pipes: [[172, 1, 0.12], [395, 1.3, 1], [820, 1.9, 1.25], [1650, 1.6, 1], [3200, 1.2, 0.24]], jet: 0.5, prop: 0.12, chop: 0.28, clatter: 0.05, drive: 1.3 },
      // Ниже и грубее, ближе к мопеду или бензопиле на низких оборотах
      B: { rpm: 4500, uneven: 0.3, jitter: 0.034, bank: 0.7, wander: 0.012, pipes: [[128, 1, 0.16], [300, 1.3, 1.1], [660, 1.9, 1.25], [1350, 1.6, 0.9], [2600, 1.2, 0.22]], jet: 0.6, prop: 0.12, chop: 0.3, clatter: 0.07, drive: 1.5 }
    }
  });

  const rng = (a) => () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  // Полосовой фильтр по кольцу: первый проход разгоняет, второй пишет, поэтому у петли нет шва
  function band(src, out, sr, f, q, gain) {
    const w = (TAU * f) / sr, al = Math.sin(w) / (2 * q), a0 = 1 + al, b0 = (al / a0) * gain, a1 = (-2 * Math.cos(w)) / a0, a2 = (1 - al) / a0, n = src.length;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = Math.max(0, n - 12000); i < n; i++) { const y = b0 * (src[i] - x2) - a1 * y1 - a2 * y2; x2 = x1; x1 = src[i]; y2 = y1; y1 = y; }
    for (let i = 0; i < n; i++) { const y = b0 * (src[i] - x2) - a1 * y1 - a2 * y2; x2 = x1; x1 = src[i]; y2 = y1; y1 = y; out[i] += y; }
  }

  function* bakeSteps(sr, v, seed) {
    const R = rng(seed), revs = Math.round((v.rpm / 60) * CFG.loopSec), n = Math.round(CFG.loopSec * sr), out = new Float32Array(n);
    // Обороты плавно гуляют; за петлю набирается целое число оборотов
    const wob = [[1, 0.5], [2, 0.36], [3, 0.3], [7, 0.2], [13, 0.12]].map(([k, a]) => [k, a * v.wander, R() * TAU]);
    const phase = (x) => { let p = x; for (const [k, a, f] of wob) p += (a / (TAU * k)) * (Math.sin(TAU * k * x + f) - Math.sin(f)); return p * revs; }; // x 0..1 → обороты
    const timeOf = (rev) => { let x = rev / revs; for (let i = 0; i < 4; i++) x -= (phase(x) - rev) / revs; return x * n; };
    yield;
    // Вспышки: две на оборот, поочерёдно в левую и правую пару цилиндров
    const banks = [new Float32Array(n), new Float32Array(n)], air = new Float32Array(n), fires = revs * 2, step = n / fires;
    let slow = 0;
    for (let k = 0; k < fires; k++) {
      slow = slow * 0.82 + (R() - 0.5) * 0.36; // сила меняется и от вспышки к вспышке, и медленнее
      const amp = (1 + (k & 1 ? -v.bank : v.bank) * 0.5) * clamp(1 + (R() - 0.5) * 2 * v.uneven + slow * v.uneven * 2, 0.35, 1.8);
      const t0 = timeOf(k / 2) + (R() - 0.5) * 2 * v.jitter * step, i0 = Math.ceil(t0), len = Math.floor(step * 1.7), b = banks[k & 1];
      for (let j = 0; j < len; j++) {
        const t = (i0 + j - t0) / sr, i = (((i0 + j) % n) + n) % n, up = 1 - Math.exp(-t / 0.00022);
        const p = up * (Math.exp(-t / 0.0007) - 0.3 * Math.exp(-t / 0.0024)); // выброс давления и разрежение за ним
        b[i] += amp * p;
        air[i] += amp * v.jet * up * Math.exp(-t / 0.0019) * (R() * 2 - 1);
      }
      if ((k & 63) === 63) yield;
    }
    for (let i = 0; i < n; i++) { banks[0][i] += air[i] * 0.5; banks[1][i] += air[i] * 0.5; }
    yield;
    for (let b = 0; b < 2; b++) for (const [f, q, g] of v.pipes) { band(banks[b], out, sr, f * (b ? 1.12 : 0.92), q, g); yield; }
    // Винт: тон лопастей и воздух, который они рубят в следе за крылом
    const hiss = new Float32Array(n), white = new Float32Array(n), tick = new Float32Array(n);
    for (let i = 0; i < n; i++) white[i] = R() * 2 - 1;
    yield;
    band(white, hiss, sr, 620, 0.6, 1); band(white, hiss, sr, 1900, 0.7, 0.55); band(white, tick, sr, 4300, 1.1, 1);
    yield;
    for (let i = 0; i < n; i++) {
      const a = TAU * 2 * phase(i / n) + 0.7, c = 0.5 + 0.5 * Math.cos(a), cut = c * c * c;
      let tone = 0;
      for (let h = 1; h <= 6; h++) tone += Math.sin(a * h + h * h * 0.6) * Math.pow(0.52, h - 1);
      out[i] += v.prop * 0.16 * tone + v.chop * hiss[i] * (0.18 + 0.82 * cut) * 0.55 + v.clatter * tick[i] * Math.pow(0.5 + 0.5 * Math.cos(a + 1.9), 8);
      if ((i & 32767) === 32767) yield;
    }
    // Мягкое насыщение и общая громкость
    let e = 0;
    for (let i = 0; i < n; i++) e += out[i] * out[i];
    const k1 = (0.32 * v.drive) / Math.sqrt(e / n);
    e = 0; let mean = 0;
    for (let i = 0; i < n; i++) { out[i] = Math.tanh(out[i] * k1); mean += out[i]; }
    mean /= n;
    for (let i = 0; i < n; i++) { out[i] -= mean; e += out[i] * out[i]; }
    const k2 = CFG.rms / Math.sqrt(e / n);
    for (let i = 0; i < n; i++) out[i] *= k2;
    return out;
  }
  CFG.rms = 0.3;
  function bake(sr, name) { const g = bakeSteps(sr, CFG.variants[name], 1361); let r; do r = g.next(); while (!r.done); return r.value; }

  class UavEngineSound {
    constructor(ctx, dest) {
      this.ctx = ctx;
      const G = (v, to) => { const g = ctx.createGain(); g.gain.value = v; g.connect(to); return g; };
      this.masterGain = G(0, dest);
      this.sway = G(1, this.masterGain); // колебание громкости: дальний звук «плывёт» в воздухе
      this.low = ctx.createBiquadFilter(); this.low.type = 'lowpass'; this.low.Q.value = 0.4; this.low.frequency.value = 6000; this.low.connect(this.sway);
      this.air = ctx.createBiquadFilter(); this.air.type = 'highshelf'; this.air.frequency.value = 1300; this.air.gain.value = 0; this.air.connect(this.low);
      this.echo = ctx.createDelay(0.05); this.echoGain = G(0.4, this.air); this.echo.connect(this.echoGain); // отражение от земли
      this.input = G(1, this.air); this.input.connect(this.echo);
      this.rate = 1; this.last = null; this.swayT = 0;
      this._start(CFG.variant);
    }
    _start(name) { // петля считается порциями не дольше ~4 мс между кадрами
      const g = bakeSteps(this.ctx.sampleRate, CFG.variants[name], 1361);
      this.name = name;
      const run = () => {
        if (this.name !== name) return;
        const t = performance.now();
        let r;
        do r = g.next(); while (!r.done && performance.now() - t < 4);
        if (!r.done) return void setTimeout(run, 12);
        const buf = this.ctx.createBuffer(1, r.value.length, this.ctx.sampleRate);
        buf.copyToChannel(r.value, 0);
        const s = this.ctx.createBufferSource();
        s.buffer = buf; s.loop = true; s.playbackRate.value = this.rate;
        s.connect(this.input); s.start();
        if (this.src) { this.src.stop(); this.src.disconnect(); }
        this.src = s;
        this.ready = true;
      };
      run();
    }
    setVariant(name) { if (CFG.variants[name] && name !== this.name) { CFG.variant = name; this._start(name); } }
    /* Каждый кадр, пока мотор слышен. d — км до камеры, src — { id, x, y, z } в единицах сцены, cam — камера,
       simDt — секунды симуляции, follow — камера летит вместе с БПЛА, agl — высоты источника и камеры над землёй, м */
    update(d, src, cam, simDt, follow, aglSrc, aglCam, kmUnits) {
      const now = this.ctx.currentTime, L = this.last;
      // Доплер только от движения самого БПЛА: камеру игрок двигает мгновенно, от неё тон прыгал бы
      let rate = 1;
      if (!follow && L && L.id === src.id && simDt > 1e-4) {
        const dx = cam.x - src.x, dy = cam.y - src.y, dz = cam.z - src.z, l = Math.hypot(dx, dy, dz) || 1;
        let v = ((src.x - L.x) * dx + (src.y - L.y) * dy + (src.z - L.z) * dz) / l / kmUnits / simDt; // км/с к камере
        if (src.lag > 0) v /= 1 + v / C_KMS; // положение уже запаздывает вместе со звуком и само движется быстрее навстречу
        rate = 1 / (1 - clamp(v, -0.09, 0.09) / C_KMS);
      }
      if (simDt > 1e-4 || !L || L.id !== src.id) this.last = { id: src.id, x: src.x, y: src.y, z: src.z };
      if (simDt > 1e-4 || follow) this.rate = rate;
      // После старта мотор набирает обороты: сначала ниже, к полной громкости выходит на полётные
      const rev = src.motor === undefined ? 1 : 0.84 + 0.16 * src.motor;
      if (this.src) this.src.playbackRate.setTargetAtTime(this.rate * rev, now, 0.07);
      // Воздух съедает верх: рядом слышен треск, за километры остаётся низкий гул
      this.low.frequency.setTargetAtTime(clamp(9000 / (1 + Math.pow(d / 0.55, 1.15)), 420, 9000), now, 0.12);
      this.air.gain.setTargetAtTime(-clamp(d * 5, 0, 16), now, 0.12);
      // Прямой звук и отражённый от земли складываются с разностью хода 2·h1·h2/d
      const gap = (2 * Math.max(1, aglSrc) * Math.max(1.6, aglCam)) / Math.max(3, d * 1000);
      this.echo.delayTime.setTargetAtTime(clamp(gap / 340, 0.0002, 0.045), now, 0.1);
      this.echoGain.gain.setTargetAtTime(0.42 * Math.exp(-gap / 9), now, 0.15);
      if (now > this.swayT) { // порывы: чем дальше, тем заметнее
        const step = 0.22 + Math.random() * 0.4, deep = clamp(d / 3, 0.04, 0.42);
        this.swayT = now + step;
        this.sway.gain.setTargetAtTime(1 - deep * Math.random(), now, step * 0.6);
      }
      this.input.gain.setTargetAtTime(0.55 + 0.95 / (1 + Math.pow(d / 0.15, 1.2)), now, 0.1); // вблизи пролёт заметно громче
    }
  }
  window.UavEngineSound = UavEngineSound;
  window.UavEngineSound.bake = bake;
})();
