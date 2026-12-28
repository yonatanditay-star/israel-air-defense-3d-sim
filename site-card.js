// Карточка пусковой или батареи ПВО прямо на карте (новый интерфейс на компьютере).
// Щелчок по метке или по самой установке: камера подлетает (вблизи остаётся на месте), рядом появляется карточка с кнопками.
// Строки у всех установок одни и те же. Таймеры и расстояние — для одной цели, остальные листаются стрелками; без цели прочерки.
// При сильном отдалении карточка прячется и возвращается, когда камера снова рядом.
(() => {
  if (!document.documentElement.classList.contains('ui2')) return;
  const engine = window.pvoEngine;
  const viewport = document.querySelector('.viewport');
  if (!engine || !viewport) return;

  const HIDE_DIST = 0.2; // ед. сцены (≈800 м): дальше карточка не показывается
  const PICK_DIST = 2; // ед. (≈8 км): ближе щелчок проверяется по самой модели, дальше она меньше пикселя
  const FAR_PX = 24; // издалека достаточно щёлкнуть рядом с местом установки
  const PICK_PX = 45;
  const STAY_DIST = 0.08; // ед. (≈320 м): вблизи камера остаётся на месте, и между соседними установками переключаются щелчком

  const EN = {
    'Пусковая установка': 'Launch site', 'Батарея ПВО': 'Defense battery', 'Цель': 'Target', 'Дистанция': 'Distance',
    'Состояние': 'State', 'Высота': 'Altitude', 'Включена': 'On', 'Выключена': 'Off', 'Нет цели': 'No target',
    'Пуск': 'Launch', 'Залп ×4': 'Salvo ×4', 'Изменить цель': 'Change target', 'Указать цель': 'Set target', 'Перенести': 'Move',
    'Удалить ПУ': 'Remove launch site', 'Выключить': 'Turn off', 'Включить': 'Turn on', 'Показать зону': 'Show zone',
    'Скрыть зону': 'Hide zone', 'К батарее': 'Fly to battery', 'Удалить батарею': 'Remove battery', 'Закрыть': 'Close', 'км': 'km',
    'м': 'm', 'с': 's', 'До пуска': 'To launch', 'До перехвата': 'To intercept', 'До цели': 'To target', 'До падения': 'To impact',
    'Пущен': 'Launched', 'Не будет': 'None', 'Предыдущая цель': 'Previous target', 'Следующая цель': 'Next target',
    'Летит на': 'Heading for', 'Сбивает': 'Engaged by', 'никто': 'no one', 'Целей нет': 'No targets', 'Ракет в полёте нет': 'No missiles in flight'
  };
  const lang = () => (window.getLanguage && window.getLanguage() === 'en' ? 'en' : 'ru');
  const t = (ru) => (lang() === 'en' ? EN[ru] || ru : ru);
  const tr = (s) => (window.i18n && window.i18n.tr ? window.i18n.tr(s) : s);

  const node = (tag, cls, txt) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    if (tag === 'button') n.type = 'button';
    return n;
  };

  const card = document.createElement('div');
  card.className = 'u-card u-glass';
  card.hidden = true;
  viewport.appendChild(card);

  let sel = null; // { kind: 'pu' | 'pvo', id }
  let shown = '';
  let raf = 0;

  const v = new THREE.Vector3();
  const w = new THREE.Vector3();
  const launcherItem = (id) => engine.getAllThreatLaunchers().find((x) => x.id === id);
  const system = (id) => engine.systems.find((s) => s.id === id);

  // Точка установки на земле; false — установки больше нет
  function anchor(kind, id, out) {
    if (kind === 'pu') {
      const found = engine._findThreatLauncherById(id);
      const l = found && found.launcher;
      if (!l) return false;
      if (l.root) l.root.getWorldPosition(out);
      else if (l.basePos) out.copy(l.basePos);
      else return false;
      return true;
    }
    const s = system(id);
    if (!s || !s.launcherPos) return false;
    out.copy(s.launcherPos);
    return true;
  }

  // Экранные координаты точки в пикселях канвы; null — за камерой
  function screen(p) {
    const r = engine.canvas.getBoundingClientRect();
    w.copy(p).project(engine.camera);
    if (w.z > 1 || w.z < -1) return null;
    return { x: (w.x * 0.5 + 0.5) * r.width, y: (-w.y * 0.5 + 0.5) * r.height, w: r.width, h: r.height };
  }

  // Расстояние от щелчка до середины подписи; Infinity — мимо
  function labelHit(label, mx, my) {
    label.getWorldPosition(v);
    const dist = engine.camera.position.distanceTo(v);
    const c = screen(v);
    if (!c) return Infinity;
    const halfH = ((label.scale.y / Math.max(1e-6, dist)) * (c.h / (2 * Math.tan((engine.camera.fov * Math.PI) / 360)))) / 2;
    const halfW = halfH * (label.userData.aspect || 3);
    return Math.abs(mx - c.x) <= halfW + 4 && Math.abs(my - c.y) <= halfH + 4 ? Math.hypot(mx - c.x, my - c.y) : Infinity;
  }

  const unitModel = (kind, id) => {
    if (kind === 'pvo') return (system(id) || {}).unitGroup || null;
    const found = engine._findThreatLauncherById(id);
    return (found && found.launcher && found.launcher.root) || null;
  };

  // Щелчок по самой модели. Сначала точно, по деталям: сквозь просвет в ближней установке выбирается дальняя.
  // Если луч прошёл между деталями, берём ближнюю установку, в габариты которой он попал
  const ray = new THREE.Raycaster();
  ray.params.Line.threshold = 0;
  ray.params.Points.threshold = 0;
  function pickModel(mx, my) {
    const r = engine.canvas.getBoundingClientRect();
    ray.setFromCamera({ x: (mx / r.width) * 2 - 1, y: 1 - (my / r.height) * 2 }, engine.camera);
    let best = null;
    let bestD = Infinity;
    const consider = (kind, id) => {
      const m = unitModel(kind, id);
      if (!m || !anchor(kind, id, v) || engine.camera.position.distanceTo(v) > PICK_DIST) return;
      const b = engine.unitBox(m);
      if (b.containsPoint(engine.camera.position) || !ray.ray.intersectBox(b, v)) return;
      const solid = ray.intersectObject(m, true).find((x) => x.object.isMesh && x.object.visible);
      const d = solid ? solid.distance : PICK_DIST + engine.camera.position.distanceTo(v);
      if (d < bestD) { bestD = d; best = { kind, id }; }
    };
    engine.getAllThreatLaunchers().forEach((x) => consider('pu', x.id));
    engine.systems.forEach((s) => consider('pvo', s.id));
    return best;
  }

  function pick(mx, my) {
    // Издалека подписи соседних установок перекрываются: берём ту, чья середина ближе к щелчку
    let byLabel = null;
    let labelD = Infinity;
    const tryLabel = (m, kind, id) => {
      const d = labelHit(m.label, mx, my);
      if (d < labelD) { labelD = d; byLabel = { kind, id }; }
    };
    if (engine.showThreatLauncherMarkers) (engine.threatLauncherMarkers || []).forEach((m) => m.launcher && tryLabel(m, 'pu', m.launcher.id));
    if (engine.showBatteryMarkers) Object.entries(engine.batteryMarkers || {}).forEach(([id, m]) => tryLabel(m, 'pvo', id));
    if (byLabel) return byLabel;
    const direct = pickModel(mx, my);
    if (direct) return direct;
    let best = null;
    let bestPx = PICK_PX;
    const consider = (kind, id) => {
      if (!anchor(kind, id, v)) return;
      const reach = engine.camera.position.distanceTo(v) > PICK_DIST ? FAR_PX : PICK_PX;
      v.y += 0.002;
      const c = screen(v);
      if (!c) return;
      const d = Math.hypot(mx - c.x, my - c.y);
      if (d < bestPx && d < reach) { bestPx = d; best = { kind, id }; }
    };
    engine.getAllThreatLaunchers().forEach((x) => consider('pu', x.id));
    engine.systems.forEach((s) => consider('pvo', s.id));
    return best;
  }

  // ---------- содержимое ----------
  function model() {
    if (sel.kind === 'pu') {
      const x = launcherItem(sel.id);
      if (!x) return null;
      return {
        color: x.color,
        title: `${tr(x.label)} №${x.index} · ${tr(x.locationName)}`,
        sub: `${t('Пусковая установка')} · ${x.minRangeKm}–${x.maxRangeKm} ${t('км')}`,
        cells: [[t('Цель'), tr(x.targetName)], [t('Дистанция'), x.hasTarget ? `${x.distanceKm} ${t('км')}` : '—']],
        actions: [['fire', 'Пуск', 'main', !x.hasTarget], ['target', x.hasTarget ? 'Изменить цель' : 'Указать цель'],
          ['move', 'Перенести'], ['salvo', 'Залп ×4', '', !x.hasTarget]],
        remove: 'Удалить ПУ'
      };
    }
    const s = system(sel.id);
    if (!s) return null;
    const on = !!engine.visibleLayers[s.id];
    return {
      color: s.color,
      title: tr(s.name),
      sub: t('Батарея ПВО'),
      cells: [[t('Состояние'), t(on ? 'Включена' : 'Выключена')], [t('Высота'), tr(s.altitudeLabel || '—')]],
      actions: [['power', on ? 'Выключить' : 'Включить', 'main'], ['move', 'Перенести'],
        ['zone', engine.isSystemDomeVisible(s.id) ? 'Скрыть зону' : 'Показать зону'], ['fly', 'К батарее']],
      remove: 'Удалить батарею'
    };
  }

  // ---------- цели установки ----------
  const live = node('div', 'u-card-live');
  const liveName = node('b');
  const livePrev = node('button', '', '‹');
  const liveNum = node('span');
  const liveNext = node('button', '', '›');
  const livePager = node('div', 'u-card-pager');
  livePager.append(livePrev, liveNum, liveNext);
  const liveHead = node('div', 'u-card-live-head');
  liveHead.append(liveName, livePager);
  const liveCells = node('div', 'u-card-cells');
  const cell = [0, 1, 2].map(() => {
    const c = node('div');
    const k = node('span');
    const val = node('b');
    c.append(k, val);
    liveCells.append(c);
    return { k, val };
  });
  const liveNote = node('div', 'u-card-live-note');
  live.append(liveHead, liveCells, liveNote);
  livePrev.addEventListener('click', () => step(-1));
  liveNext.addEventListener('click', () => step(1));

  let targetId = null; // выбранная цель; держится, пока она жива
  const forecasts = new Map(); // id цели → прогноз; считается раз в секунду, между расчётами идёт по часам самой цели

  const interceptorOf = (th) => engine.interceptors.find((ic) => ic.alive && ic.threat === th && !(ic.coast > 0));
  // ПВО: цели, по которым батарея работает (ждёт пуска или уже выпустила перехватчик). ПУ: её ракеты в полёте
  function targets() {
    const list = engine.threats.filter((th) => {
      if (!th.alive) return false;
      if (sel.kind === 'pu') return th.launcherId === sel.id;
      const ic = interceptorOf(th);
      if (ic) return ic.system.id === sel.id;
      return !!th.assignedSystem && th.assignedSystem.id === sel.id && !th.interceptorLaunched && !th.noReengage && !th.ironDomeMissed;
    });
    // падающая ступень в списке угроз не числится, но батарея может сбивать и её
    if (sel.kind === 'pvo') {
      engine.interceptors.forEach((ic) => {
        if (ic.alive && !(ic.coast > 0) && ic.system.id === sel.id && ic.threat && ic.threat.alive && !list.includes(ic.threat)) list.push(ic.threat);
      });
    }
    return list;
  }
  function step(d) {
    const list = targets();
    if (!list.length) return;
    const i = list.findIndex((th) => th.id === targetId);
    targetId = list[(i + d + list.length) % list.length].id;
    renderLive();
  }
  function forecast(th) {
    const now = performance.now();
    const key = `${th.assignedSystem ? th.assignedSystem.id : ''}|${th.interceptorLaunched}|${th.noReengage}`;
    let f = forecasts.get(th.id);
    if (!f || f.key !== key || now - f.at > 1000) {
      f = { key, at: now, el: th.elapsedSim, ...engine.predictEngagement(th) };
      forecasts.set(th.id, f);
    }
    const past = th.elapsedSim - f.el;
    const left = (x) => (x === null ? null : Math.max(0, x - past));
    return { impact: left(f.impactSec), launch: left(f.launchSec), hit: left(f.hitSec) };
  }
  const time = (sec) => {
    if (sec === null || !Number.isFinite(sec)) return '—';
    if (sec < 10) return `${sec.toFixed(1)} ${t('с')}`;
    const n = Math.ceil(sec);
    return n < 60 ? `${n} ${t('с')}` : `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
  };
  const range = (a, b) => {
    const km = a.distanceTo(b) / window.KM_TO_UNITS;
    return km < 1 ? `${Math.round(km * 1000)} ${t('м')}` : `${km < 20 ? km.toFixed(1) : Math.round(km)} ${t('км')}`;
  };
  const put = (n, txt) => { if (n.textContent !== txt) n.textContent = txt; };

  function renderLive() {
    const list = targets();
    const names = sel.kind === 'pvo' ? ['До пуска', 'До перехвата', 'До цели'] : ['До падения', 'До перехвата', 'До цели'];
    const fill = (title, count, values, note) => {
      put(liveName, title);
      livePager.hidden = !count;
      put(liveNum, count);
      names.forEach((k, n) => { put(cell[n].k, t(k)); put(cell[n].val, values[n]); });
      put(liveNote, note);
    };
    if (!list.length) {
      targetId = null;
      forecasts.clear();
      fill(t(sel.kind === 'pvo' ? 'Целей нет' : 'Ракет в полёте нет'), '', ['—', '—', '—'], `${t(sel.kind === 'pvo' ? 'Летит на' : 'Сбивает')}: —`);
      return;
    }
    let i = list.findIndex((th) => th.id === targetId);
    if (i < 0) { i = 0; targetId = list[0].id; }
    const th = list[i];
    const pos = th.currentPos || engine._threatPosAt(th, th.t);
    const ic = interceptorOf(th);
    const f = ic && sel.kind === 'pvo' ? null : forecast(th); // перехватчик уже летит: время даёт он сам
    const hit = ic ? engine._estimateTimeToIntercept(ic) : f.hit;
    let values;
    let note;
    if (sel.kind === 'pvo') {
      const from = ic ? ic.pos : system(sel.id).launcherPos;
      values = [ic ? t('Пущен') : f.launch === null ? t('Не будет') : time(f.launch), time(hit), range(from, pos)];
      note = `${t('Летит на')}: ${th.impactArea ? tr(th.impactArea) : '—'}`;
    } else {
      const by = ic ? ic.system : f.hit !== null ? th.assignedSystem : null;
      v.set(th.target.x, th.target.y || 0, th.target.z);
      values = [time(f.impact), time(hit), range(pos, v)];
      note = `${t('Сбивает')}: ${by ? tr(by.name) : t('никто')}`;
    }
    fill(tr(th.label), list.length > 1 ? `${i + 1}/${list.length}` : '', values, note);
    livePrev.setAttribute('aria-label', t('Предыдущая цель'));
    liveNext.setAttribute('aria-label', t('Следующая цель'));
  }

  function render() {
    const m = model();
    if (!m) { close(); return; }
    renderLive();
    const key = JSON.stringify([m, lang()]);
    if (key === shown) return;
    shown = key;
    card.textContent = '';
    const head = node('div', 'u-card-head');
    const dot = node('i');
    dot.style.background = m.color;
    const x = node('button', 'u-card-x', '✕');
    x.setAttribute('aria-label', t('Закрыть'));
    x.addEventListener('click', close);
    head.append(dot, node('b', '', m.title), x);
    const cells = node('div', 'u-card-cells');
    m.cells.forEach(([k, val]) => {
      const c = node('div');
      c.append(node('span', '', k), node('b', '', val));
      cells.append(c);
    });
    const grid = node('div', 'u-card-grid');
    m.actions.forEach(([act, name, cls, off]) => {
      const b = node('button', `u-card-btn ${cls || ''}`, t(name));
      b.disabled = !!off;
      b.addEventListener('click', () => run(act));
      grid.append(b);
    });
    const del = node('button', 'u-card-btn danger', t(m.remove));
    del.addEventListener('click', () => run('remove'));
    grid.append(del);
    card.append(head, node('div', 'u-card-sub', m.sub), cells, live, grid);
  }

  function needMarkers(kind) {
    const btn = document.getElementById(kind === 'pu' ? 'btnMarkThreatLaunchers' : 'btnMarkBatteries');
    const on = kind === 'pu' ? engine.showThreatLauncherMarkers : engine.showBatteryMarkers;
    if (!on && btn) btn.click();
  }

  function run(act) {
    const { kind, id } = sel;
    if (kind === 'pu') {
      if (act === 'fire') engine.launchFromThreatLauncher(id);
      else if (act === 'salvo') {
        // пуски по очереди по времени симуляции: на паузе залп тоже ждёт
        for (let i = 0; i < 4; i++) (engine._simSchedule || (engine._simSchedule = [])).push({ remainingSim: i * 0.7, fn: () => engine.launchFromThreatLauncher(id) });
      } else if (act === 'target') { needMarkers(kind); engine.startEditLauncherTarget(id); close(); }
      else if (act === 'move') { needMarkers(kind); engine.startMoveLauncherMode(id); close(); }
      else if (act === 'remove') { close(); engine.removeThreatLauncher(id); }
    } else {
      if (act === 'power') engine.setLayerVisible(id, !engine.visibleLayers[id]);
      else if (act === 'zone') {
        if (engine.showDomes) { const b = document.getElementById('btnDomes'); if (b) b.click(); else engine.setShowDomes(false); }
        else engine.toggleSystemDome(id);
      } else if (act === 'fly') engine.focusOnDefenseSystem(id);
      else if (act === 'move') { needMarkers(kind); engine.startMoveDefenseMode(id); close(); }
      else if (act === 'remove') { close(); engine.removeDefenseSystem(id); }
    }
    if (sel) render();
  }

  // ---------- положение ----------
  // Пока карточка открыта, метка этой установки спрятана: название и точка уже есть в самой карточке
  let maskedMarker = null;
  function maskMarker(on) {
    let g = null;
    if (on && sel) {
      const m = sel.kind === 'pvo' ? (engine.batteryMarkers || {})[sel.id] : (engine.threatLauncherMarkers || []).find((x) => x.launcher && x.launcher.id === sel.id);
      g = m ? m.group : null;
    }
    if (maskedMarker && maskedMarker !== g) maskedMarker.visible = true;
    if (g) g.visible = false;
    maskedMarker = g;
  }
  const hideCard = () => { card.hidden = true; maskMarker(false); };
  function place() {
    if (!sel) return;
    raf = requestAnimationFrame(place);
    const busy = engine.trailerRunning || engine.powerRunning || (engine.power4 && engine.power4.active) || engine.savedCamBeforeSlowMo || engine.menuLocked;
    if (busy || !anchor(sel.kind, sel.id, v) || engine.camera.position.distanceTo(v) > HIDE_DIST) { hideCard(); return; }
    const c = screen(v);
    if (!c) { hideCard(); return; }
    card.hidden = false;
    maskMarker(true);
    const at = layout(c);
    card.style.transform = `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px)`;
  }

  // Прямоугольник модели на экране
  function screenRect(b) {
    const q = { l: Infinity, r: -Infinity, t: Infinity, b: -Infinity };
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z);
      const p = screen(v);
      if (!p) return null;
      q.l = Math.min(q.l, p.x); q.r = Math.max(q.r, p.x); q.t = Math.min(q.t, p.y); q.b = Math.max(q.b, p.y);
    }
    return q;
  }

  // Карточка стоит над моделью. Если сверху нет места, она отходит туда, где меньше закрывает эту и соседние установки,
  // чтобы по ним можно было щёлкнуть. Место меняется, только когда новое заметно лучше: карточка не прыгает
  // Панели интерфейса лежат поверх карточки: под них она не уходит
  let panels = [];
  let panelsAt = -1e9;
  function uiPanels() {
    if (performance.now() - panelsAt > 300) {
      panelsAt = performance.now();
      const o = engine.canvas.getBoundingClientRect();
      panels = [...document.querySelectorAll('.u-right > *, .u-dock > *, .u-panel, .u-playing')].map((n) => n.getBoundingClientRect())
        .filter((r) => r.width && r.height).map((r) => ({ l: r.left - o.left, r: r.right - o.left, t: r.top - o.top, b: r.bottom - o.top, k: 20 }));
    }
    return panels;
  }

  let spot = 0;
  function layout(c) {
    const cw = card.offsetWidth;
    const ch = card.offsetHeight;
    const own = box.isEmpty() ? null : screenRect(box);
    const m = own || { l: c.x - 40, r: c.x + 40, t: c.y - 40, b: c.y };
    const maxX = c.w - cw - 8;
    const fit = (x, y) => ({ x: Math.max(72, Math.min(maxX, x)), y: Math.max(8, Math.min(c.h - ch - 40, y)) }); // снизу строка с авторами карты
    const midY = (m.t + m.b - ch) / 2;
    const spots = [fit(c.x - cw / 2, m.t - ch - 16), fit(m.r + 16, midY), fit(m.l - cw - 16, midY), fit(c.x - cw / 2, m.b + 16), fit(72, 8), fit(maxX - 306, 8), fit(72, c.h)];
    const rects = [m, ...uiPanels()];
    const add = (kind, id) => {
      const o = (kind !== sel.kind || id !== sel.id) && unitModel(kind, id);
      if (!o || !anchor(kind, id, v) || engine.camera.position.distanceTo(v) > STAY_DIST) return;
      const q = screenRect(engine.unitBox(o));
      if (q) rects.push(q);
    };
    engine.getAllThreatLaunchers().forEach((x) => add('pu', x.id));
    engine.systems.forEach((x) => add('pvo', x.id));
    const cover = spots.map((p) => rects.reduce((sum, q) => sum
      + Math.max(0, Math.min(p.x + cw, q.r) - Math.max(p.x, q.l)) * Math.max(0, Math.min(p.y + ch, q.b) - Math.max(p.y, q.t)) * (q.k || 1), 0));
    const best = cover.indexOf(Math.min(...cover));
    if (cover[spot] - cover[best] > cw * ch * 0.12) spot = best;
    return spots[spot];
  }

  const box = new THREE.Box3();
  function measure() {
    box.makeEmpty();
    const model = unitModel(sel.kind, sel.id);
    if (model) { model.updateMatrixWorld(true); box.setFromObject(model); }
    if (model && anchor(sel.kind, sel.id, v)) box.min.y = Math.max(box.min.y, v.y - 0.004); // площадка под землёй не в счёт
  }

  function open(next) {
    sel = next;
    targetId = null;
    shown = '';
    spot = 0;
    if (anchor(next.kind, next.id, v) && engine.camera.position.distanceTo(v) < STAY_DIST) {
      if (next.kind === 'pvo') engine.selectSystem(next.id);
    } else {
      if (next.kind === 'pu') engine.focusOnThreatLauncher(next.id);
      else engine.focusOnDefenseSystem(next.id);
      // точку взгляда чуть выше установки: модель уходит ниже центра и над ней есть место для карточки
      engine.targetCam.targetY += engine.targetCam.distance * (next.kind === 'pu' ? 0.11 : 0.16);
    }
    measure();
    render();
    cancelAnimationFrame(raf);
    place();
  }

  function close() {
    sel = null;
    shown = '';
    hideCard();
    cancelAnimationFrame(raf);
  }

  // ---------- щелчки ----------
  let down = null;
  let lastHitAt = -1e9;
  engine.canvas.addEventListener('pointerdown', (e) => {
    down = e.button === 0 && !e.shiftKey && !engine.placementMode && !engine.menuLocked ? { x: e.clientX, y: e.clientY, focus: engine.focusedThreatId } : null;
  });
  engine.canvas.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) { down = null; return; }
    const focus = down.focus;
    down = null;
    if (engine.focusedThreatId && engine.focusedThreatId !== focus) return; // этим щелчком выбрали летящую ракету
    if (engine.trailerRunning || engine.powerRunning || (engine.power4 && engine.power4.active)) return;
    const r = engine.canvas.getBoundingClientRect();
    const hit = pick(e.clientX - r.left, e.clientY - r.top);
    if (hit) lastHitAt = performance.now();
    if (hit && sel && !card.hidden && hit.kind === sel.kind && hit.id === sel.id) return; // карточка уже открыта, камеру не дёргаем
    if (hit) open(hit);
    else if (sel) close();
  });
  // Над установкой или меткой курсор становится рукой: видно, что по ней можно щёлкнуть
  let hoverAt = 0;
  engine.canvas.addEventListener('pointermove', (e) => {
    if (e.buttons || performance.now() - hoverAt < 80) return;
    hoverAt = performance.now();
    const off = engine.placementMode || engine.menuLocked || engine.trailerRunning || engine.powerRunning || (engine.power4 && engine.power4.active);
    const r = engine.canvas.getBoundingClientRect();
    engine.canvas.style.cursor = !off && pick(e.clientX - r.left, e.clientY - r.top) ? 'pointer' : '';
  });
  // Двойной щелчок по карте возвращает общий вид; по установке он не должен уносить камеру прочь
  window.addEventListener('dblclick', (e) => {
    if (e.target === engine.canvas && performance.now() - lastHitAt < 600) e.stopImmediatePropagation();
  }, true);
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape' && sel && !card.hidden) { close(); e.stopImmediatePropagation(); }
  }, true);
  setInterval(() => { if (sel && !document.hidden) render(); }, 200);
})();
