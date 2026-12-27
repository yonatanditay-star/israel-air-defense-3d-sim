// Звук падающей ступени: в плотных слоях — низкий рваный рёв потока, ниже 20 км он плавно переходит в свист падения.
// Шумовые заготовки и фильтры — из reentry-sound.js (там же, где рёв боеголовки), здесь своя громкость слоёв.
(function () {
  'use strict';
  const CFG = {
    hearKm: 4, level: 0.62,
    roarKm: [68, 27],     // гул нарастает от верхней высоты к нижней
    thinKm: [95, 82], thin: 0.62, // в разреженном воздухе, пока плазма только разгорается, — тихий низкий гул
    whistleKm: [22, 13],  // и на этих высотах уступает место свисту
    whistleHz: [430, 980] // у земли ниже, на большой скорости выше
  };
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const ss = (a, b, x) => { const k = clamp01((x - a) / (b - a)); return k * k * (3 - 2 * k); };

  class StageFallAudio extends window.ReentrySound {
    // roar, tone — доли гула и свиста 0…1; near — близость; ms — скорость; side — насколько корпус летит боком 0…1
    mix(volume, roar, tone, near, ms, side) {
      const now = this.ctx.currentTime, to = (p, v, t = 0.12) => p.setTargetAtTime(v, now, t);
      const beat = 0.72 + 0.28 * side; // кувыркание: поперёк потока ступень гудит громче и ниже
      to(this.out.gain, volume, 0.08);
      to(this.air.frequency, 450 + 6500 * Math.pow(near, 1.6));
      to(this.rumble.gain.gain, 1.25 * roar * beat, 0.09);
      to(this.rumble.f.frequency, 95 + 55 * roar);
      to(this.roar.gain.gain, 3.6 * Math.pow(roar, 0.8) * beat + 0.35 * tone, 0.09);
      to(this.roar.f.frequency, 135 + 120 * roar * (1.15 - 0.3 * side) + 150 * tone, 0.12);
      to(this.roar.f2.frequency, 950 + 500 * roar);
      to(this.roar.src.playbackRate, 0.62 + 0.2 * roar, 0.3);
      to(this.crackle.gain.gain, 0.22 * roar * roar);
      to(this.hiss.gain.gain, 0.05 * roar + 0.05 * tone);
      to(this.hiss.f.frequency, 1500);
      const f = CFG.whistleHz[0] + (CFG.whistleHz[1] - CFG.whistleHz[0]) * clamp01((ms - 190) / 330);
      to(this.whistle.gain.gain, 7 * tone * (0.55 + 0.45 * (1 - side)), 0.09);
      to(this.whistle.f.frequency, f * (1.06 - 0.12 * side), 0.1);
      to(this.whistle.f2.frequency, f * (1.06 - 0.12 * side), 0.1);
      this.whistle.f.Q.value = 9; this.whistle.f2.Q.value = 7;
    }

    // Самая слышная ступень кадра. Звук запаздывает по скорости звука: слышно то место пути, откуда он успел долететь.
    // Пока ступень быстрее звука, до камеры впереди неё не доходит ничего. За выбранной ступенью камера летит рядом: без задержки
    static pick(e) {
      const fall = e.spentStages && e.spentStages.fall, km = window.KM_TO_UNITS, cam = e.camera.position;
      let best = null;
      if (!fall) return null;
      const T = e._sndClock || 0, trails = e._stageTrails || (e._stageTrails = []), delay = e._soundDelayOn();
      for (const s of trails) s.on = false;
      for (const b of e.spentStages.boosters) {
        const f = b.fall;
        if (!f || !f.alive || b.vel.y >= 0) continue;
        const v = b.vel.length() / km, q = b.m.mesh.quaternion, ax = 2 * (q.x * q.z + q.w * q.y), ay = 2 * (q.y * q.z - q.w * q.x), az = 1 - 2 * (q.x * q.x + q.y * q.y);
        const along = v > 0 ? Math.abs(ax * b.vel.x + ay * b.vel.y + az * b.vel.z) / (v * km) : 0, side = Math.sqrt(Math.max(0, 1 - along * along));
        if (!f.snd) trails.push((f.snd = new window.SoundTrail(b.id, 20)));
        f.snd.push(T, b.pos.x, b.pos.y, b.pos.z, v, side);
        f.snd.on = true;
        f.snd.loud = f.own ? f.loud : 1;
      }
      for (const s of trails) {
        const p = !delay || s.owner === e.focusedThreatId ? (s.on ? s.live : null) : s.hear(cam, T, km);
        if (!p) continue;
        const alt = p.y / km, d = Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z) / km, v = p.speed;
        if (d >= CFG.hearKm || alt > CFG.thinKm[0]) continue;
        const near = 1 - d / CFG.hearKm, tone = 1 - ss(CFG.whistleKm[1], CFG.whistleKm[0], alt), thin = CFG.thin * (1 - ss(CFG.thinKm[1], CFG.thinKm[0], alt)), roar = (thin + (1 - thin) * (1 - ss(CFG.roarKm[1], CFG.roarKm[0], alt))) * (1 - 0.93 * tone);
        const volume = near * near * CFG.level * (s.loud ?? 1) * Math.min(1, roar + 0.85 * tone);
        if (best && best.volume >= volume) continue;
        best = { volume, roar, tone, near, ms: v * 1000, side: p.extra, lag: T - p.sec, d };
      }
      if (trails.length) e._stageTrails = trails.filter((s) => s.on || (!s.over && delay && T - s.live.sec < 20));
      return best && best.volume > 0.002 ? best : null;
    }
    play(q) { if (q) this.mix(q.volume, q.roar, q.tone, q.near, q.ms, q.side); else this.silence(0.03); }
  }
  StageFallAudio.CONFIG = CFG;
  window.StageFallAudio = StageFallAudio;
})();
