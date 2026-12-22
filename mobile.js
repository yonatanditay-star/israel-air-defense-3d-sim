// Интерфейс для телефонов и планшетов (Android/iOS). Работает только с классом is-mobile на <html>
// (его ставит скрипт в <head> index.html), поэтому версия для ПК не меняется.
// Панели и кнопки те же, что на ПК: здесь они лишь раскладываются по нижним карточкам и вкладкам.
(() => {
  const root = document.documentElement;
  const engine = window.pvoEngine;
  if (!root.classList.contains('is-mobile') || !engine) return;

  const $ = (id) => document.getElementById(id);
  const body = document.body;
  const viewport = document.querySelector('.viewport');

  const ICONS = {
    launch: '<path d="M12 3c3.5 2.4 5 5.8 5 9.4L14.6 16H9.4L7 12.400C7 8.800 8.500 5.400 12 3z"/><circle cx="12" cy="10" r="1.700"/><path d="M9.500 16l-1 4.500L12 18.500l3.500 2-1-4.500"/>',
    defense: '<path d="M12 3l7 3v5c0 4.500-3 8.300-7 10-4-1.700-7-5.500-7-10V6l7-3z"/><path d="M9 12l2.200 2.200L15.200 10"/>',
    threats: '<circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>',
    battle: '<path d="M4 20V11M10 20V4M16 20v-7M21 20H3"/>',
    map: '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 12.500l9 5 9-5"/><path d="M3 17l9 5 9-5"/>',
    pause: '<path d="M8 5v14M16 5v14"/>',
    play: '<path d="M7 4.500l12 7.500-12 7.500z"/>',
    home: '<path d="M4 11l8-7 8 7"/><path d="M6 10v10h12V10"/>',
    top: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M12 8v8M8 12h8"/>',
    pan: '<path d="M12 3v18M3 12h18M12 3l-2.500 2.500M12 3l2.500 2.500M12 21l-2.500-2.500M12 21l2.500-2.500M3 12l2.500-2.500M3 12l2.500 2.500M21 12l-2.500-2.500M21 12l-2.500 2.500"/>',
    orbit: '<path d="M20 12a8 8 0 1 1-2.500-5.800"/><path d="M20.500 3.500v4h-4"/>',
    hide: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'
  };
  const svg = (name) =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.900" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  const el = (tag, cls, html) => {
    const n = document.createElement(tag);
    n.className = cls;
    if (html) n.innerHTML = html;
    if (tag === 'button') n.type = 'button';
    return n;
  };

  // ---------- Нижняя навигация и карточки ----------
  const SHEETS = {
    launch: { label: 'Пуск', node: document.querySelector('.hud-bottom') },
    defense: { label: 'ПВО', node: document.querySelector('.hud-left'), tab: 'defense' },
    threats: { label: 'Угрозы', node: document.querySelector('.hud-left'), tab: 'launchers' },
    battle: { label: 'Бой', node: document.querySelector('.hud-right') },
    map: { label: 'Карта', node: document.querySelector('.hud-top') }
  };
  const nav = el('nav', 'm-nav');
  nav.setAttribute('aria-label', 'Разделы');
  Object.entries(SHEETS).forEach(([key, s]) => {
    const b = el('button', 'm-nav-btn', `${svg(key)}<span>${s.label}</span>`);
    b.dataset.sheet = key;
    b.addEventListener('click', () => setSheet(current === key ? null : key));
    nav.appendChild(b);
  });
  viewport.appendChild(nav);

  let current = null;
  let reopenAfterPlacement = null;

  function setSheet(key) {
    const s = key ? SHEETS[key] : null;
    if (s && s.tab) {
      // Повторный клик по уже активной вкладке ПВО закрыл бы открытую карточку комплекса
      const tab = document.querySelector(`.left-tab[data-left-tab="${s.tab}"]`);
      if (tab && !tab.classList.contains('active')) tab.click();
    }
    current = key || null;
    if (current) body.dataset.msheet = current;
    else delete body.dataset.msheet;
    nav.querySelectorAll('.m-nav-btn').forEach((b) => {
      const on = b.dataset.sheet === current;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    // Пока журнал боя не на экране, важные события приходят всплывающими уведомлениями (логика app.js)
    body.classList.toggle('right-collapsed', current !== 'battle');
    updateOffset();
  }

  // Ручка: потянуть карточку вниз — закрыть. Тянуть можно и за верхний край самой карточки.
  new Set(Object.values(SHEETS).map((s) => s.node)).forEach((node) => {
    const grip = el('div', 'm-grip');
    grip.setAttribute('aria-hidden', 'true');
    node.prepend(grip);
    let y0 = null;
    grip.addEventListener('pointerdown', (e) => {
      y0 = e.clientY;
      grip.setPointerCapture(e.pointerId);
      node.style.transition = 'none';
    });
    grip.addEventListener('pointermove', (e) => {
      if (y0 !== null) node.style.setProperty('--m-drag', `${Math.max(0, e.clientY - y0)}px`);
    });
    const end = (e) => {
      if (y0 === null) return;
      const dy = e.clientY - y0;
      y0 = null;
      node.style.transition = '';
      node.style.removeProperty('--m-drag');
      if (e.type === 'pointerup' && (dy > 50 || Math.abs(dy) < 6)) setSheet(null);
    };
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
  });

  // ---------- Верхняя строка состояния ----------
  const status = el(
    'button',
    'm-status',
    '<span><b data-k="live">0</b>в небе</span><span><b class="ok" data-k="statIntercepted">0</b>сбито</span>' +
      '<span><b class="warn" data-k="statMissed">0</b>прорывы</span><span><b class="ok" data-k="statEfficiency">—</b>КПД</span>'
  );
  status.setAttribute('aria-label', 'Открыть боевую сводку');
  status.addEventListener('click', () => setSheet(current === 'battle' ? null : 'battle'));
  viewport.appendChild(status);
  const cell = (k) => status.querySelector(`[data-k="${k}"]`);
  ['statIntercepted', 'statMissed', 'statEfficiency'].forEach((id) => {
    const src = $(id);
    if (!src) return;
    const copy = () => {
      cell(id).textContent = src.textContent;
    };
    new MutationObserver(copy).observe(src, { childList: true, characterData: true, subtree: true });
    copy();
  });

  // ---------- Карточка слежения ----------
  const follow = el(
    'div',
    'm-follow',
    '<div class="m-follow-main"><b data-f="name"></b><div><span data-f="alt"></span><span data-f="spd"></span><span data-f="tti"></span></div></div>' +
      '<button type="button" class="m-follow-stage" hidden></button>' +
      '<button type="button" class="m-follow-close" aria-label="Прекратить слежение">✕</button>'
  );
  const fset = (k, v) => {
    follow.querySelector(`[data-f="${k}"]`).textContent = v;
  };
  follow.querySelector('.m-follow-close').addEventListener('click', () => engine.unfollowThreat());
  const stageBtn = follow.querySelector('.m-follow-stage');
  stageBtn.addEventListener('click', () => engine.toggleStageFollow());
  viewport.appendChild(follow);
  window.addEventListener('pvo:threats', (e) => {
    const { focused, live } = e.detail;
    cell('live').textContent = String(live);
    follow.classList.toggle('show', !!focused);
    if (!focused) return;
    const onStage = focused.kind === 'stage';
    stageBtn.hidden = !(onStage ? focused.hasWarhead : focused.stageState);
    stageBtn.disabled = !onStage && focused.stageState === 'wait';
    const stageText = onStage ? 'Боеголовка' : 'Ступень';
    if (stageBtn.textContent !== stageText) stageBtn.textContent = stageText;
    fset('name', focused.label || '');
    fset('alt', Number.isFinite(focused.altitudeKm) ? `↑ ${focused.altitudeKm.toFixed(1)} км` : '');
    fset('spd', focused.speedLabel || '');
    fset('tti', onStage ? focused.stateLabel : focused.ttiLabel ? `⏱ ${focused.ttiLabel}` : '');
  });

  // ---------- Правая колонка быстрых кнопок ----------
  const rail = el('div', 'm-rail');
  const railBtn = (icon, label, fn) => {
    const b = el('button', 'm-rail-btn', svg(icon));
    b.setAttribute('aria-label', label);
    b.addEventListener('click', () => fn(b));
    rail.appendChild(b);
    return b;
  };
  const speedBtn = (v) => document.querySelector(`[data-timescale="${v}"]`);
  const activeSpeed = () => {
    const a = document.querySelector('[data-timescale].active');
    return a ? a.dataset.timescale : '1';
  };
  let lastSpeed = '1';
  const playBtn = railBtn('pause', 'Пауза', () => {
    const now = activeSpeed();
    if (now !== '0') lastSpeed = now;
    const target = speedBtn(now === '0' ? lastSpeed : '0');
    if (target) target.click();
  });
  const syncPlay = () => {
    const paused = activeSpeed() === '0';
    playBtn.innerHTML = svg(paused ? 'play' : 'pause');
    playBtn.classList.toggle('active', paused);
    playBtn.setAttribute('aria-label', paused ? 'Продолжить' : 'Пауза');
  };
  const pauseSrc = speedBtn('0');
  if (pauseSrc) new MutationObserver(syncPlay).observe(pauseSrc, { attributes: true, attributeFilter: ['class'] });
  const preset = (name) => () => document.querySelector(`[data-preset="${name}"]`).click();
  railBtn('home', 'Обзор', preset('iso'));
  railBtn('top', 'Вид сверху', preset('top'));
  const touchModeBtn = railBtn(engine.touchMode === 'pan' ? 'pan' : 'orbit', engine.touchMode === 'pan' ? 'Один палец: двигает карту' : 'Один палец: осмотр с места', (b) => {
    engine.touchMode = engine.touchMode === 'pan' ? 'orbit' : 'pan';
    const pan = engine.touchMode === 'pan';
    b.innerHTML = svg(pan ? 'pan' : 'orbit');
    b.classList.toggle('active', !pan);
    b.setAttribute('aria-label', pan ? 'Один палец: двигает карту' : 'Один палец: осмотр с места');
    hint(pan ? 'Один палец двигает карту' : 'Один палец: осмотр с места, два — зум и сдвиг');
  });
  touchModeBtn.classList.toggle('active', engine.touchMode !== 'pan');
  railBtn('hide', 'Скрыть интерфейс', () => $('btnToggleHud').click());
  viewport.appendChild(rail);

  const hintEl = el('div', 'm-hint');
  viewport.appendChild(hintEl);
  let hintTimer = 0;
  function hint(text, ms = 1800) {
    hintEl.textContent = text;
    hintEl.classList.add('show');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => hintEl.classList.remove('show'), ms);
  }

  // ---------- Полный экран ----------
  const tools = $('btnHelp') && $('btnHelp').parentElement;
  if (tools && document.fullscreenEnabled) {
    const fs = el('button', 'cam-btn icon-toggle', 'Во весь экран');
    fs.addEventListener('click', () => {
      const p = document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen({ navigationUI: 'hide' });
      if (p && p.catch) p.catch(() => {});
    });
    document.addEventListener('fullscreenchange', () => fs.classList.toggle('active', !!document.fullscreenElement));
    tools.appendChild(fs);
  }

  // ---------- Центр карты сдвигается в свободную от карточки часть экрана ----------
  let off = { x: 0, y: 0 };
  let goal = { x: 0, y: 0 };
  let raf = 0;
  function updateOffset() {
    goal = { x: 0, y: 0 };
    const node = current && SHEETS[current].node;
    if (node && !body.classList.contains('trailer-active') && !body.classList.contains('hud-hidden')) {
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (w > h) goal.x = -Math.min(node.offsetWidth, w * 0.5) / 2;
      else goal.y = Math.min(node.offsetHeight, h * 0.6) / 2;
    }
    if (!raf) raf = requestAnimationFrame(stepOffset);
  }
  function stepOffset() {
    raf = 0;
    off.x += (goal.x - off.x) * 0.22;
    off.y += (goal.y - off.y) * 0.22;
    const done = Math.abs(goal.x - off.x) + Math.abs(goal.y - off.y) < 0.5;
    if (done) off = { ...goal };
    const w = engine.canvas.clientWidth;
    const h = engine.canvas.clientHeight;
    if (off.x || off.y) engine.camera.setViewOffset(w, h, off.x, off.y, w, h);
    else engine.camera.clearViewOffset();
    if (!done) raf = requestAnimationFrame(stepOffset);
  }
  const ro = new ResizeObserver(updateOffset);
  new Set(Object.values(SHEETS).map((s) => s.node)).forEach((n) => ro.observe(n));
  window.addEventListener('resize', updateOffset);

  // ---------- Карточки уступают место карте, когда действие происходит на ней ----------
  document.addEventListener('click', (e) => {
    const t = e.target.closest(
      '#btnDetailFly, #btnPuFly, #btnDetailTest, #btnPuFire, .target-group-row, #btnHelp, #btnOpenMenu, #btnTrailer, .power-opt'
    );
    if (t) setSheet(null);
    if (e.target.closest('#btnStartSim')) {
      setSheet('launch');
      hint('Один палец — карта, два — масштаб, поворот и наклон', 4200);
    }
  });
  let wasPlacing = false;
  new MutationObserver(() => {
    const placing = body.classList.contains('placing-defense');
    if (placing === wasPlacing) {
      updateOffset();
      return;
    }
    wasPlacing = placing;
    if (placing) {
      reopenAfterPlacement = current;
      setSheet(null);
    } else if (reopenAfterPlacement) {
      setSheet(reopenAfterPlacement);
      reopenAfterPlacement = null;
    }
  }).observe(body, { attributes: true, attributeFilter: ['class'] });

  // ---------- Тексты под сенсорный экран ----------
  const touchText = (s) =>
    s
      .replace(/Кликните на карте/g, 'Коснитесь карты')
      .replace(/кликните на карте/g, 'коснитесь карты')
      .replace(/Кликните/g, 'Коснитесь')
      .replace(/кликните/g, 'коснитесь')
      .replace(/Нажмите кнопку пуска на нижней панели/g, 'Нажмите «Пуск» внизу')
      .replace(/угрозу внизу/g, 'угрозу на вкладке «Пуск»')
      .replace(/\s*\(ESC\)/g, '');
  const fixText = (node) => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const n = walker.currentNode;
      const v = touchText(n.nodeValue);
      if (v !== n.nodeValue) n.nodeValue = v;
    }
  };
  ['.hud-left', '.hud-right', '#placementBanner'].forEach((sel) => {
    const n = document.querySelector(sel);
    fixText(n);
    new MutationObserver(() => fixText(n)).observe(n, { childList: true, subtree: true, characterData: true });
  });
  const steps = document.querySelector('.help-steps');
  if (steps) {
    steps.innerHTML = [
      ['Карта', 'один палец двигает карту, два пальца меняют масштаб, поворачивают и наклоняют её. Двойное касание приближает.'],
      ['Пуск', 'выберите тип угрозы или «Залп всех». Здесь же размер залпа и скорость времени. Кнопка <code>+</code> ставит новую пусковую точку на карте.'],
      ['ПВО и Угрозы', 'карточки комплексов и пусковых установок: перелёт камеры, перенос, тест, смена цели.'],
      ['Бой', 'сводка, список целей и журнал. Коснитесь цели, чтобы камера следила за ней; ✕ отключает слежение.'],
      ['Справа', 'пауза, обзор, вид сверху, режим одного пальца (сдвиг или вращение) и чистый экран.']
    ]
      .map(([t, d], i) => `<div class="help-step"><span class="help-num">${i + 1}</span><div><b>${t}</b> — ${d}</div></div>`)
      .join('');
  }
  const restore = $('btnRestoreHud');
  if (restore) restore.textContent = 'Показать интерфейс';

  // Источники карты: одна строка, по касанию раскрывается целиком
  const attr = $('mapAttribution');
  if (attr) {
    attr.addEventListener('click', (e) => {
      if (!attr.classList.contains('open')) e.preventDefault();
      if (!e.target.closest('a') || !attr.classList.contains('open')) attr.classList.toggle('open');
    });
  }

  setSheet(null);
})();
