// Карточка пусковой или батареи ПВО прямо на карте (новый интерфейс на компьютере).
// Щелчок по метке или по самой установке: камера подлетает, над установкой появляется карточка с кнопками.
// При сильном отдалении карточка прячется и возвращается, когда камера снова рядом.
(() => {
  if (!document.documentElement.classList.contains('ui2')) return;
  const engine = window.pvoEngine;
  const viewport = document.querySelector('.viewport');
  if (!engine || !viewport) return;

  const HIDE_DIST = 0.2; // ед. сцены (≈800 м): дальше карточка не показывается
  const PICK_DIST = 2; // ед. (≈8 км): по самой модели щёлкают только вблизи, по метке — с любой высоты
  const PICK_PX = 45;

  const EN = {
    'Пусковая установка': 'Launch site', 'Батарея ПВО': 'Defense battery', 'Цель': 'Target', 'Дистанция': 'Distance',
    'Состояние': 'State', 'Высота': 'Altitude', 'Включена': 'On', 'Выключена': 'Off', 'Нет цели': 'No target',
    'Пуск': 'Launch', 'Залп ×4': 'Salvo ×4', 'Изменить цель': 'Change target', 'Указать цель': 'Set target', 'Перенести': 'Move',
    'Удалить ПУ': 'Remove launch site', 'Выключить': 'Turn off', 'Включить': 'Turn on', 'Показать зону': 'Show zone',
    'Скрыть зону': 'Hide zone', 'К батарее': 'Fly to battery', 'Удалить батарею': 'Remove battery', 'Закрыть': 'Close', 'км': 'km'
  };
  const lang = () => (window.getLanguage && window.getLanguage() === 'en' ? 'en' : 'ru');
  const t = (ru) => (lang() === 'en' ? EN[ru] || ru : ru);
  const tr = (s) => (window.i18n && window.i18n.tr ? window.i18n.tr(s) : s);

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

  function labelHit(label, mx, my) {
    label.getWorldPosition(v);
    const dist = engine.camera.position.distanceTo(v);
    const c = screen(v);
    if (!c) return false;
    const halfH = ((label.scale.y / Math.max(1e-6, dist)) * (c.h / (2 * Math.tan((engine.camera.fov * Math.PI) / 360)))) / 2;
    const halfW = halfH * (label.userData.aspect || 3);
    return Math.abs(mx - c.x) <= halfW + 4 && Math.abs(my - c.y) <= halfH + 4;
  }

  function pick(mx, my) {
    if (engine.showThreatLauncherMarkers) {
      for (const m of engine.threatLauncherMarkers || []) {
        if (m.launcher && labelHit(m.label, mx, my)) return { kind: 'pu', id: m.launcher.id };
      }
    }
    if (engine.showBatteryMarkers) {
      for (const [id, m] of Object.entries(engine.batteryMarkers || {})) {
        if (labelHit(m.label, mx, my)) return { kind: 'pvo', id };
      }
    }
    let best = null;
    let bestPx = PICK_PX;
    const consider = (kind, id) => {
      if (!anchor(kind, id, v) || engine.camera.position.distanceTo(v) > PICK_DIST) return;
      v.y += 0.002;
      const c = screen(v);
      if (!c) return;
      const d = Math.hypot(mx - c.x, my - c.y);
      if (d < bestPx) { bestPx = d; best = { kind, id }; }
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

  const node = (tag, cls, txt) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    if (tag === 'button') n.type = 'button';
    return n;
  };

  function render() {
    const m = model();
    if (!m) { close(); return; }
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
    card.append(head, node('div', 'u-card-sub', m.sub), cells, grid);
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
  function place() {
    if (!sel) return;
    raf = requestAnimationFrame(place);
    const busy = engine.trailerRunning || engine.powerRunning || (engine.power4 && engine.power4.active) || engine.savedCamBeforeSlowMo || engine.menuLocked;
    if (busy || !anchor(sel.kind, sel.id, v) || engine.camera.position.distanceTo(v) > HIDE_DIST) { card.hidden = true; return; }
    const c = screen(v);
    if (!c) { card.hidden = true; return; }
    // карточка стоит выше самой верхней точки модели на экране, чтобы не закрывать установку
    let head = c.y - 40;
    if (!box.isEmpty()) {
      for (let i = 0; i < 8; i++) {
        v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
        const q = screen(v);
        if (q && q.y < head) head = q.y;
      }
    }
    card.hidden = false;
    const cw = card.offsetWidth;
    const ch = card.offsetHeight;
    const left = Math.max(72, Math.min(c.w - cw - 8, c.x - cw / 2));
    const top = Math.max(8, Math.min(c.h - ch - 8, head - ch - 16));
    card.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }

  const box = new THREE.Box3();
  function measure() {
    box.makeEmpty();
    let model = null;
    if (sel.kind === 'pu') {
      const found = engine._findThreatLauncherById(sel.id);
      model = found && found.launcher && found.launcher.root;
    } else {
      const s = system(sel.id);
      model = s && s.unitGroup;
    }
    if (model) { model.updateMatrixWorld(true); box.setFromObject(model); }
  }

  function open(next) {
    sel = next;
    shown = '';
    if (next.kind === 'pu') engine.focusOnThreatLauncher(next.id);
    else engine.focusOnDefenseSystem(next.id);
    // точку взгляда чуть выше установки: модель уходит ниже центра и над ней есть место для карточки
    engine.targetCam.targetY += engine.targetCam.distance * (next.kind === 'pu' ? 0.11 : 0.16);
    measure();
    render();
    cancelAnimationFrame(raf);
    place();
  }

  function close() {
    sel = null;
    shown = '';
    card.hidden = true;
    cancelAnimationFrame(raf);
  }

  // ---------- щелчки ----------
  let down = null;
  engine.canvas.addEventListener('pointerdown', (e) => {
    down = e.button === 0 && !e.shiftKey && !engine.placementMode && !engine.menuLocked ? { x: e.clientX, y: e.clientY } : null;
  });
  engine.canvas.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) { down = null; return; }
    down = null;
    if (engine.trailerRunning || engine.powerRunning || (engine.power4 && engine.power4.active)) return;
    const r = engine.canvas.getBoundingClientRect();
    const hit = pick(e.clientX - r.left, e.clientY - r.top);
    if (hit) open(hit);
    else if (sel) close();
  });
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape' && sel && !card.hidden) { close(); e.stopImmediatePropagation(); }
  }, true);
  setInterval(() => { if (sel && !document.hidden) render(); }, 300);
})();
