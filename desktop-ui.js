// Новый интерфейс для компьютера: левая колонка с разделами, панель времени и боя справа, пуск внизу, меню по центру.
// Прежние кнопки и поля остаются в разметке скрытыми, и вся логика по-прежнему в app.js: здесь каждая настройка
// нажимает прежнюю кнопку и показывает её состояние. Часть готовых узлов (карточки батарей, пусковых и цели) перенесена целиком.
// Класс ui2 на <html> ставит скрипт в <head> index.html. Прежний вид: ?ui=old. На телефоне работает mobile.js.
(() => {
  const root = document.documentElement;
  if (!root.classList.contains('ui2')) return;
  const engine = window.pvoEngine;
  if (!engine) { root.classList.remove('ui2'); return; }

  const $ = (id) => document.getElementById(id);
  const body = document.body;
  const viewport = document.querySelector('.viewport');

  // ==================== ПЕРЕВОД ====================
  const EN = {
    'Выдвинуть или спрятать кнопку интерфейса': 'Show or tuck away the interface button',
    'Слои': 'Layers', 'ПВО': 'Defense', 'Угрозы': 'Threats', 'Сценарии': 'Scenarios', 'Кино': 'Cinema', 'Камера': 'Camera',
    'Звук': 'Sound', 'Справка': 'Help', 'Меню': 'Menu', 'Язык: русский или английский': 'Language: Russian or English',
    'Разделы': 'Sections', 'Закрыть': 'Close',
    'Спутник': 'Satellite', 'Тактическая': 'Tactical', 'Стиль карты': 'Map style', 'Природа': 'Nature', 'Обстановка': 'On the map',
    'Атмосфера': 'Atmosphere', 'Облака 2': 'Clouds 2', 'Объёмные кучевые облака с тенями, стоят на месте над картой.': 'Volumetric cumulus with shading, fixed in place over the map.', 'Облака': 'Clouds', 'Облачность': 'Cloud cover', 'Дымка': 'Haze', '3D-горы': '3D terrain',
    'Границы': 'Borders', 'Купола': 'Domes', 'Шлейфы': 'Trails', 'Боевые цели': 'Live targets', 'Обломки': 'Debris', 'Отметки': 'Markers',
    'Светло-серые точки на падающих ступенях ракет. По умолчанию скрыты, чтобы не путать их с боевыми целями.': 'Light grey dots on falling rocket stages. Hidden by default so you don\'t confuse them with live targets.', 'Подписи': 'Labels',
    'Зерно плёнки': 'Film grain', 'Нет': 'Off', 'Лёгкое': 'Light', 'Сильное': 'Strong',
    'Батареи ПВО': 'Defense batteries', 'Поставить ПВО': 'Place battery', 'Выключить все': 'Turn all off', 'Включить все': 'Turn all on',
    'Шанс перехвата': 'Intercept chance', 'Все комплексы': 'All systems', 'Железный купол': 'Iron Dome', 'Праща Давида': "David's Sling",
    'Хец-2': 'Arrow 2', 'Хец-3': 'Arrow 3', 'Метки батарей на карте': 'Battery markers',
    '100% — штатная эффективность системы, а не гарантированное попадание. Снижение ползунка уменьшает базовый шанс по всем целям системы (минимум 0%).': '100% is the system\'s nominal efficiency, not a guaranteed hit. Lowering the slider reduces base hit chance across all targets (minimum 0%).',
    'Шахаб-3': 'Shahab-3', 'Гадр': 'Ghadr', 'КР': 'Cruise', 'Дрон': 'Drone', 'Град': 'Grad', 'БЧ': 'Warheads',
    'не перехватывает': 'does not intercept', 'Другие цели': 'Other targets', 'Расчёт шанса перехвата': 'Intercept chance breakdown',
    'Зоны обороны': 'Defense zones', 'Легенда зон обороны': 'Defense zones legend',
    'Красный': 'Red', 'Оранжевый': 'Orange', 'Фиолетовый': 'Purple', 'Синий': 'Blue',
    'Железный купол не работает по БЧ (Шахаб-3 / Гадр).': 'Iron Dome never engages ballistic warheads (Shahab-3 / Ghadr).',
    'По БПЛА первым стреляет Железный купол, Праща Давида в запасе.': 'Against UAVs Iron Dome fires first, David\'s Sling is the backup.',
    'Полупрозрачные зоны приоритета ПВО на карте (красная, оранжевая, фиолетовая, синяя).': 'Semi-transparent priority defense zones on the map (red, orange, purple, blue).',
    'Пусковые установки': 'Launch sites', 'Новая пусковая': 'New launch site', 'Метки пусковых на карте': 'Launch site markers',
    'Батарей пока нет. Поставьте первую на карту.': 'No batteries yet. Place the first one on the map.',
    'Пусковых пока нет. Поставьте первую на карту.': 'No launch sites yet. Place the first one on the map.',
    'Боевые сценарии': 'Battle scenarios', 'Готовые ролики': 'Ready-made films', 'Запустить': 'Start',
    'Синхронный удар': 'Synchronized strike', 'апрель 2024': 'April 2024',
    '14 БПЛА, 6 крылатых ракет, 7 «Гадр» и 5 «Шахаб-3» подходят одновременно.': '14 drones, 6 cruise missiles, 7 Ghadr and 5 Shahab-3 missiles arrive at the same time.',
    'Баллистическая перегрузка': 'Ballistic overload', 'октябрь 2024': 'October 2024',
    '10 «Шахаб-3» и 12 «Гадр» летят из трёх точек Ирана. Ракет «Хец-3» на всех не хватит, остальных встречает «Праща Давида».': "10 Shahab-3 and 12 Ghadr missiles come from three points in Iran. There are not enough Arrow 3 interceptors for all of them, so David's Sling takes the rest.",
    'Два фронта': 'Two fronts', 'осень 2024': 'Fall 2024',
    'С востока 4 «Гадр», 2 «Шахаб-3» и 4 крылатые ракеты, с севера 25 ракет РСЗО и 4 БПЛА.': '4 Ghadr, 2 Shahab-3 and 4 cruise missiles from the east, 25 rockets and 4 drones from the north.',
    'Атака на север': 'Attack on the north', 'Южный Ливан': 'Southern Lebanon',
    '9 ракет РСЗО и 5 БПЛА летят из Южного Ливана по городам севера Израиля.': '9 rockets and 5 drones fly from southern Lebanon at cities in northern Israel.',
    'Передача между эшелонами': 'Handoff between layers', 'проверка': 'Test',
    '«Хец-3» выключается, и «Шахаб-3» должны сбить «Хец-2» или «Праща Давида».': "Arrow 3 is turned off, so Arrow 2 or David's Sling has to stop the Shahab-3.",
    '«Шахаб-3» против «Хец-3»': 'Shahab-3 vs. Arrow 3', '«Гадр» против «Хец-2»': 'Ghadr vs. Arrow 2',
    'РСЗО против «Железного купола»': 'Rockets vs. Iron Dome', '«Шахаб-3» без перехвата': 'Shahab-3, no intercept', 'Хайфа, дневной залп': 'Haifa, daytime barrage',
    'Залп и перехваты': 'Barrage and intercepts', 'Трейлер': 'Trailer', 'Шесть глав, все системы': 'Six chapters, every system',
    'Очистить небо': 'Clear the sky', 'Сбросить счёт': 'Reset stats',
    'Идёт ролик': 'Film is playing', 'Остановить': 'Stop',
    'Пока пусто': 'Nothing here yet', 'Здесь будут фильмы, которые вы запишете сами.': 'Films you record yourself will appear here.',
    'Вращение вокруг точки': 'Circle around a point', 'Включено: мышь двигает камеру по кругу вокруг того, на что вы смотрите. Выключено: камера стоит на месте и только поворачивается.': 'On: the mouse moves the camera in a circle around what you are looking at. Off: the camera stays put and only turns.', 'Обзор': 'Overview', 'Сверху': 'From above', 'Вид': 'View', 'Подлетать к пусковой': 'Fly to launch site', 'Картинка': 'Picture',
    'Чувствительность': 'Sensitivity', 'Осмотр': 'Look around', 'Движение': 'Movement', 'Зум': 'Zoom', 'Плавность': 'Smoothness',
    'Инверсия по горизонтали': 'Invert horizontal', 'Инверсия по вертикали': 'Invert vertical', 'Чистый экран': 'Hide interface', 'Сбросить': 'Reset',
    'Громкость': 'Volume', 'Звук включён': 'Sound on', 'Задержка звука': 'Sound delay', 'Атмосфера / Шум ветра': 'Atmosphere / wind noise', 'Громкость ветра': 'Wind volume', 'Тихий шум воздуха: лёгкий бриз у земли, ветер на высоте, тишина в космосе. Пуски и взрывы его приглушают.': 'Quiet air noise: a light breeze near the ground, wind at altitude, silence in space. Launches and explosions turn it down.', 'Проверить взрыв на расстоянии': 'Test an explosion at a distance',
    '0.3 км': '0.3 km', '1.5 км': '1.5 km', '5 км': '5 km', '12 км': '12 km',
    'Выберите угрозу внизу и нажмите «Пуск».': 'Pick a threat at the bottom and press Launch.',
    'Следите за перехватом, замедлите время справа вверху.': 'Watch the intercept. Slow down time at the top right.',
    'Поставьте свои батареи в разделе «ПВО».': 'Place your own batteries in the Defense section.',
    'Управление': 'Controls', 'Полёт': 'Fly', 'Ниже и выше': 'Down and up', 'Левая кнопка мыши': 'Left mouse button', 'Сдвиг карты': 'Move the map',
    'Правая кнопка мыши': 'Right mouse button', 'Приближение': 'Zoom', 'Колесо': 'Mouse wheel', 'Обзор и вид сверху': 'Overview and top view',
    'Пауза': 'Pause', 'Пробел': 'Space', 'Следить за ступенью ракеты': 'Follow rocket stage', 'Отмена': 'Cancel',
    'Запущено': 'Launched', 'Сбито': 'Intercepted', 'Прорвалось': 'Got through', 'КПД': 'Success',
    'Медленно': 'Slowest', 'Замедлить': 'Slow', 'Обычно': 'Normal', 'Ускорить': 'Speed up', 'Замедлять при перехвате': 'Slow down at intercept',
    'Цели': 'Targets', 'Журнал боя': 'Combat log', 'Свернуть или развернуть': 'Collapse or expand',
    'Следить': 'Follow', 'Камера следит': 'Camera following', 'Отпустить камеру': 'Release camera', 'Шанс прорыва': 'Leak rate',
    'Перехватчиков': 'Interceptors', 'Очистить журнал': 'Clear log',
    'Сейчас в небе пусто.': 'The sky is empty right now.', 'Здесь появятся пуски и перехваты.': 'Launches and intercepts will appear here.',
    'Перехват': 'Intercept', 'Прорыв': 'Got through', 'Пуск': 'Launch', 'Внимание': 'Warning',
    'Станнер': 'Stunner', 'Промах': 'Miss', 'Передача цели': 'Target handed off', 'Ракеты кончились': 'Out of interceptors', 'Следующие цели берут другие батареи.': 'Other batteries take the next targets.',
    'Отделилась ступень': 'Stage separated', 'Отделилась первая ступень': 'First stage separated', 'Боевая часть в космосе': 'Kill vehicle in space', 'Отделился ускоритель': 'Booster separated',
    'Не опасна': 'No threat', 'Летит в пустое место, перехватчик не нужен.': 'Heading for open ground, no interceptor needed.', 'Упала в пустом месте': 'Fell on open ground',
    'Нет цели': 'No target set', 'Укажите цель пусковой в разделе «Угрозы».': 'Set a target for the launch site in the Threats section.',
    'Нет пусковой': 'No launch site', 'Поставьте её в разделе «Угрозы».': 'Place one in the Threats section.', 'Цель': 'Target', 'Слишком далеко': 'Too far', 'Слишком близко': 'Too close',
    'Цель указана': 'Target set', 'Пусковая перенесена': 'Launch site moved', 'Пусковая удалена': 'Launch site removed',
    'Новая батарея': 'New battery', 'Батарея перенесена': 'Battery moved', 'Батарея удалена': 'Battery removed',
    'высота {n} км': 'altitude {n} km', 'Встреча с целью через {n} с': 'Meets the target in {n} s', 'Попадание: {p}': 'Hit: {p}',
    'Обнаружен у самой границы': 'Spotted right at the border',
    'БПЛА': 'Drone', 'РСЗО': 'Rockets', 'Крылатая': 'Cruise', 'Гадр': 'Ghadr', 'Шахаб-3': 'Shahab-3', 'Залп всех': 'Launch all',
    'Выбрать угрозу': 'Choose a threat', 'Сколько запускать за раз': 'How many to launch at once', 'Выйти из сценария': 'Exit scenario',
    'Настройка симуляции': 'Simulation setup', 'Изменения сразу видны на карте за окном': 'Changes show right away on the map behind this window',
    'Готовый шаблон': 'Ready-made setup', '4 батареи ПВО и 5 пусковых уже на карте': '4 defense batteries and 5 launch sites already on the map',
    'Чистая карта': 'Empty map', 'Всё расставляете сами': 'You place everything yourself', 'Карта и слои': 'Map and layers',
    'Продолжить': 'Resume', 'Начать симуляцию': 'Start simulation', 'Начать заново': 'Start over',
    'Включено': 'On', 'Выключено': 'Off',
    'Наведите курсор на настройку, и здесь появится её описание.': 'Point at a setting to see what it does.',
    'Голубое свечение воздуха вокруг Земли. Чем выше камера, тем темнее небо, вплоть до космоса.': 'The blue glow of air around the Earth. The higher the camera, the darker the sky, all the way to space.',
    'Объёмные облака над картой. Сколько их, задаёт «Облачность».': '3D clouds above the map. "Cloud cover" sets how many there are.',
    'Сколько облаков на небе: от ясного до почти закрытого.': 'How cloudy the sky is, from clear to almost fully covered.',
    'Лёгкий туман вдали: далёкая земля светлеет и размывается, как в жизни.': 'A light mist in the distance: faraway land looks paler and softer, as in real life.',
    'Горы и холмы поднимаются над картой. Если выключить, земля станет плоской.': 'Mountains and hills rise above the map. Turn it off and the ground becomes flat.',
    'Линии границ между странами.': 'Border lines between countries.',
    'Купол показывает, где батарея может сбить цель: край — предельная дальность перехвата, верх — предельная высота. Это не дальность радара.': 'A dome shows where the battery can hit a target: the edge is the maximum intercept range, the top is the maximum altitude. It is not the radar range.',
    'Линии за ракетами, по которым виден их путь.': 'Lines behind missiles that show their path.',
    'Яркие метки на ракетах, чтобы не терять их издалека. Без них видны только настоящие огни.': "Bright markers on missiles so you don't lose them from far away. Without them you see only the real lights.",
    'Названия городов и стран на карте.': 'Names of cities and countries on the map.',
    'Мелкий шум на картинке, как у настоящей камеры. На ракеты и перехваты не влияет.': 'Fine noise in the picture, like a real camera. It does not affect missiles or intercepts.',
    'При каждом пуске камера сама перелетает к пусковой установке.': 'The camera flies to the launch site by itself at every launch.',
    'Камера поворачивается в обратную сторону при движении мыши влево и вправо.': 'The camera turns the opposite way when you move the mouse left or right.',
    'Камера поворачивается в обратную сторону при движении мыши вверх и вниз.': 'The camera turns the opposite way when you move the mouse up or down.',
    'Далёкий взрыв сначала виден, а слышен позже, как в жизни.': 'You see a distant explosion first and hear it later, as in real life.',
    'Яркие значки над всеми батареями ПВО.': 'Bright icons above every defense battery.',
    'Яркие значки над всеми пусковыми установками.': 'Bright icons above every launch site.'
  };
  const isEn = () => !!window.getLanguage && window.getLanguage() === 'en';
  const t = (ru, p) => {
    let s = isEn() ? EN[ru] || ru : ru;
    if (p) for (const k in p) s = s.replace(`{${k}}`, p[k]);
    return s;
  };
  // названия мест, целей и комплексов приходят из движка по-русски, их переводит общий словарь
  const tr = (s) => (window.i18n && window.i18n.tr ? window.i18n.tr(s) : s);
  const set = (n, s) => { if (n.textContent !== s) n.textContent = s; };

  // ==================== КИРПИЧИКИ ====================
  const ICONS = {
    lay: '<path d="M12 4l9 5-9 5-9-5zM4 13.500l8 4.500 8-4.500"/>', sh: '<path d="M12 3.500l7 2.600V12c0 4-3 6.900-7 8.500-4-1.600-7-4.500-7-8.500V6.100z"/>',
    th: '<path d="M4 20L15 9M15 9l5-5-1.500 7.500zM15 9l-2.500-3.500"/>', sc: '<path d="M5 6h14M5 12h9M5 18h11"/><circle cx="18" cy="12" r="1.500"/>',
    ci: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 11l5-3v8l-5-3"/>',
    cam: '<circle cx="12" cy="12" r="7.500"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>',
    so: '<path d="M4 10v4h3l5 4V6L7 10zM15.500 9a4 4 0 010 6M18 6.500a8 8 0 010 11"/>', mute: '<path d="M4 10v4h3l5 4V6L7 10zM16 9.500l5 5M21 9.500l-5 5"/>',
    q: '<circle cx="12" cy="12" r="8.500"/><path d="M9.700 9.500a2.400 2.400 0 114 1.800c-1 .8-1.700 1.200-1.700 2.400M12 16.700v.1"/>',
    se: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
    pa: '<path d="M9 6v12M15 6v12"/>', pl: '<path d="M8 5.500l10 6.500-10 6.500z"/>', dn: '<path d="M7 10l5 5 5-5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>', x: '<path d="M7 7l10 10M17 7L7 17"/>'
  };
  const ico = (n, small) => `<svg class="u-i${small ? ' small' : ''}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;
  const el = (tag, cls, html) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    if (tag === 'button') n.type = 'button';
    return n;
  };
  const labels = []; // [узел, русский текст, атрибут или null]: переписываются при смене языка
  const text = (n, ru, attr) => {
    labels.push([n, ru, attr || null]);
    if (attr) n.setAttribute(attr, t(ru)); else set(n, t(ru));
    return n;
  };
  const span = (ru, cls, tag) => text(el(tag || 'span', cls), ru);
  const add = (p, ...kids) => { kids.forEach((k) => k && p.appendChild(k)); return p; };
  const syncs = []; // функции, которые приводят вид к состоянию симулятора
  const button = (ru, cls, fn) => {
    const b = text(el('button', `u-btn ${cls || ''}`), ru);
    b.addEventListener('click', fn);
    return b;
  };
  const caption = (ru) => span(ru, 'u-cap', 'div');

  // Настройка с описанием: наведение или фокус показывают его в карточке внизу того же окна
  const describe = (row, name, about, state) => {
    row.classList.add('u-has-hint');
    const show = () => {
      const host = row.closest('.u-panel, .u-menu');
      if (host && host.hintCard) host.hintCard.show(row, name, about, state);
    };
    row.addEventListener('pointerenter', show);
    row.addEventListener('focusin', show);
    row.addEventListener('pointerleave', () => {
      const host = row.closest('.u-panel, .u-menu');
      if (host && host.hintCard) host.hintCard.clear(row);
    });
  };
  const hintCard = (host) => {
    const box = el('div', 'u-hint');
    const head = el('div', 'u-hint-head');
    const name = el('b'), state = el('span'), about = el('div', 'u-hint-text');
    add(box, add(head, name, state), about);
    let cur = null, last = [];
    const draw = () => {
      box.classList.toggle('empty', !cur);
      set(name, cur ? t(cur[1]) : '');
      set(state, cur && cur[3] ? cur[3]() : '');
      set(about, t(cur ? cur[2] : 'Наведите курсор на настройку, и здесь появится её описание.'));
    };
    host.hintCard = {
      show: (...a) => { if (cur) cur[0].classList.remove('hinted'); cur = last = a; a[0].classList.add('hinted'); draw(); },
      clear: (row) => { row.classList.remove('hinted'); if (cur && cur[0] === row) { cur = null; draw(); } }
    };
    syncs.push(draw);
    draw();
    return box;
  };

  const toggle = (ru, get, act, about) => {
    const row = el('button', 'u-row u-toggle');
    row.setAttribute('role', 'switch');
    add(row, span(ru), el('i', 'u-sw'));
    row.addEventListener('click', () => { act(); sync(); });
    syncs.push(() => {
      const on = String(!!get());
      if (row.getAttribute('aria-checked') !== on) row.setAttribute('aria-checked', on);
    });
    if (about) describe(row, ru, about, () => t(get() ? 'Включено' : 'Выключено'));
    return row;
  };
  // Ползунок повторяет прежний: двигает его и берёт у него же подпись
  const slider = (ru, src, label, opt = {}) => {
    const row = el('label', 'u-row u-slider');
    const inp = el('input');
    inp.type = 'range';
    ['min', 'max', 'step'].forEach((k) => { if (src[k] !== '') inp[k] = src[k]; });
    const val = el('span', 'u-num');
    if (opt.color) row.style.setProperty('--c', opt.color);
    if (opt.icon) add(row, el('span', 'u-slider-ico', ico(opt.icon))), text(inp, ru, 'aria-label');
    else add(row, span(ru, 'u-slider-name'));
    add(row, inp, val);
    inp.addEventListener('input', () => {
      src.value = inp.value;
      if (src.dispatchEvent) src.dispatchEvent(new Event('input', { bubbles: true }));
      sync();
    });
    syncs.push(() => {
      if (inp.value !== String(src.value)) inp.value = src.value;
      const lo = Number(inp.min || 0), hi = Number(inp.max || 100);
      inp.style.setProperty('--p', `${((inp.value - lo) / (hi - lo)) * 100}%`);
      set(val, typeof label === 'function' ? label() : label ? label.textContent : '');
    });
    if (opt.about) describe(row, ru, opt.about, () => val.textContent);
    return row;
  };
  const segment = (ru, items, get, act) => {
    const box = text(el('div', 'u-seg'), ru, 'aria-label');
    box.setAttribute('role', 'group');
    items.forEach(([key, name]) => {
      const b = span(name, '', 'button');
      b.type = 'button';
      b.addEventListener('click', () => { act(key); sync(); });
      syncs.push(() => b.setAttribute('aria-pressed', String(get() === key)));
      add(box, b);
    });
    return box;
  };
  const press = (id) => () => $(id).click();

  // ==================== НАСТРОЙКИ, ОБЩИЕ ДЛЯ РАЗДЕЛОВ И МЕНЮ ====================
  const attribution = $('mapAttribution');
  const mapStyle = () => segment('Стиль карты', [['satellite', 'Спутник'], ['tactical', 'Тактическая']],
    () => attribution.dataset.style, (k) => { if (attribution.dataset.style !== k) $('btnMapStyle').click(); });
  const dayMode = () => segment('Время суток', [['day', 'День'], ['sunset', 'Закат'], ['night', 'Ночь']],
    () => engine.dayTime.mode, (k) => window.pvoSetDayMode(k));
  const LAYERS = {
    atmo: ['Атмосфера', () => engine.showAtmosphere, 'btnAtmosphere', 'Голубое свечение воздуха вокруг Земли. Чем выше камера, тем темнее небо, вплоть до космоса.'],
    clouds: ['Облака', () => engine.showClouds, 'btnClouds', 'Объёмные облака над картой. Сколько их, задаёт «Облачность».'],
    clouds2: ['Облака 2', () => engine.showClouds2, 'btnClouds2', 'Объёмные кучевые облака с тенями, стоят на месте над картой.'],
    haze: ['Дымка', () => engine.showHaze, 'btnHaze', 'Лёгкий туман вдали: далёкая земля светлеет и размывается, как в жизни.'],
    terrain: ['3D-горы', () => engine.showTerrain3D, 'btnTerrain3D', 'Горы и холмы поднимаются над картой. Если выключить, земля станет плоской.'],
    borders: ['Границы', () => engine.showBorders, 'btnBorders', 'Линии границ между странами.'],
    domes: ['Купола', () => engine.showDomes, 'btnDomes', 'Купол показывает, где батарея может сбить цель: край — предельная дальность перехвата, верх — предельная высота. Это не дальность радара.'],
    trails: ['Шлейфы', () => engine.showTrails, 'btnTrails', 'Линии за ракетами, по которым виден их путь.'],
    dots: ['Боевые цели', () => engine.showDots, 'btnDots', 'Яркие метки на ракетах, чтобы не терять их издалека. Без них видны только настоящие огни.'],
    debris: ['Обломки', () => engine.showDebris, 'btnDebris', 'Светло-серые точки на падающих ступенях ракет. По умолчанию скрыты, чтобы не путать их с боевыми целями.'],
    labels: ['Подписи', () => engine.showLabels, 'btnLabels', 'Названия городов и стран на карте.']
  };
  const layer = (k) => { const [ru, get, id, about] = LAYERS[k]; return toggle(ru, get, press(id), about); };
  const cloudCover = () => slider('Облачность', $('smCloudAmount'), $('smCloudAmountVal'), { about: 'Сколько облаков на небе: от ясного до почти закрытого.' });

  const GRAIN = { light: 0.05, strong: 0.15 };
  const grainLevel = () => (!engine.filmGrain || !engine.filmGrain.on ? 'off' : engine.filmGrain.intensity > 0.1 ? 'strong' : 'light');
  const grain = () => {
    if (!engine.filmGrain) return null;
    const row = el('div', 'u-row u-grain');
    add(row, span('Зерно плёнки', 'u-slider-name'), segment('Зерно плёнки', [['off', 'Нет'], ['light', 'Лёгкое'], ['strong', 'Сильное']], grainLevel, (k) => {
      if (k !== 'off') {
        $('smGrainAmount').value = String(GRAIN[k]);
        $('smGrainAmount').dispatchEvent(new Event('input'));
      }
      if (engine.filmGrain.on !== (k !== 'off')) $('btnGrain').click();
    }));
    describe(row, 'Зерно плёнки', 'Мелкий шум на картинке, как у настоящей камеры. На ракеты и перехваты не влияет.',
      () => t({ off: 'Нет', light: 'Лёгкое', strong: 'Сильное' }[grainLevel()]));
    return row;
  };

  // Общая громкость: свой регулятор после ограничителя, поэтому баланс звуков не меняется
  const volume = {
    value: '100', min: '0', max: '100', step: '1', node: null,
    apply() { if (this.node) this.node.gain.value = (this.value / 100) ** 2; },
    dispatchEvent() {
      this.apply();
      try { localStorage.setItem('pvoVolume', this.value); } catch (e) {}
    }
  };
  try {
    const v = localStorage.getItem('pvoVolume');
    if (v !== null && v !== '' && v >= 0 && v <= 100) volume.value = v;
  } catch (e) {}
  const plugVolume = (ctx) => {
    volume.node = ctx.createGain();
    volume.node.connect(ctx.destination);
    volume.apply();
  };
  const makeOut = engine._makeAudioOut;
  if (makeOut && !engine.audioCtx) {
    engine._makeAudioOut = (ctx) => {
      plugVolume(ctx);
      return makeOut.call(engine, { createGain: () => ctx.createGain(), createWaveShaper: () => ctx.createWaveShaper(), createDynamicsCompressor: () => ctx.createDynamicsCompressor(), destination: volume.node });
    };
  }
  const volumeRow = (icon) => slider('Громкость', volume, () => `${volume.value}%`, { icon });
  const delayBox = document.querySelector('#soundPanel input');
  const soundDelay = () => delayBox && toggle('Задержка звука', () => delayBox.checked, () => delayBox.click(), 'Далёкий взрыв сначала виден, а слышен позже, как в жизни.');

  const COLORS = { 'iron-dome': '#4fb3e8', 'davids-sling': '#a994f0', 'arrow-2': '#eaa23c', 'arrow-3': '#ee7486' };
  const PK_RULE = '100% — штатная эффективность системы, а не гарантированное попадание. Снижение ползунка уменьшает базовый шанс по всем целям системы (минимум 0%).';
  const PK_ROWS = {
    'arrow-3': [['sh3', 'Шахаб-3'], [null, 'Другие цели']],
    'arrow-2': [['sh3', 'Шахаб-3'], ['ghadr', 'Гадр'], [null, 'Другие цели']],
    'davids-sling': [['cruise', 'КР'], ['drone', 'Дрон'], ['ghadr', 'Гадр'], ['sh3', 'Шахаб-3'], [null, 'Град']],
    'iron-dome': [['grad', 'Град'], ['drone', 'Дрон'], ['cruise', 'КР'], [null, 'БЧ']]
  };

  const popovers = [];
  const attachPopover = (btn, tip, onUpdate, keepOpenWithin) => {
    document.body.appendChild(tip);
    let pinned = false, hideTimer = 0;
    const place = () => {
      const r = btn.getBoundingClientRect();
      if (!r.width && !r.height) { close(true); return; }
      const pad = 10, gap = 10;
      const w = tip.offsetWidth || 300, h = tip.offsetHeight || 90;
      let left = Math.max(pad, Math.min(window.innerWidth - w - pad, r.right - w + 8));
      let top = r.top - h - gap;
      let below = false;
      if (top < pad) { top = Math.min(window.innerHeight - h - pad, r.bottom + gap); below = true; }
      const ax = Math.max(14, Math.min(w - 14, r.left + r.width / 2 - left));
      tip.style.left = `${Math.round(left)}px`;
      tip.style.top = `${Math.round(top)}px`;
      tip.style.setProperty('--ax', `${Math.round(ax)}px`);
      tip.classList.toggle('below', below);
    };
    const show = () => {
      clearTimeout(hideTimer);
      popovers.forEach((p) => { if (p.tip !== tip && !p.isPinned()) p.close(false); });
      if (onUpdate) onUpdate();
      place();
      tip.classList.add('open');
      btn.classList.add('hover');
    };
    const close = (force) => {
      clearTimeout(hideTimer);
      if (pinned && !force) return;
      pinned = false;
      tip.classList.remove('open', 'pinned');
      btn.classList.remove('on', 'hover');
    };
    const scheduleHide = () => {
      clearTimeout(hideTimer);
      if (pinned) return;
      hideTimer = setTimeout(() => close(false), 120);
    };
    btn.addEventListener('mouseenter', show);
    btn.addEventListener('mouseleave', scheduleHide);
    tip.addEventListener('mouseenter', () => clearTimeout(hideTimer));
    tip.addEventListener('mouseleave', scheduleHide);
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (pinned) { close(true); return; }
      popovers.forEach((p) => { if (p.tip !== tip) p.close(true); });
      pinned = true;
      btn.classList.add('on');
      tip.classList.add('pinned');
      show();
    });
    const entry = { tip, btn, keepOpenWithin, isPinned: () => pinned, close, place };
    popovers.push(entry);
    return entry;
  };
  document.addEventListener('pointerdown', (ev) => {
    popovers.forEach((p) => {
      if (!p.tip.classList.contains('open')) return;
      if (p.tip.contains(ev.target) || p.btn.contains(ev.target)) return;
      if (p.keepOpenWithin && p.keepOpenWithin.contains(ev.target)) return;
      p.close(true);
    });
  }, true);
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') popovers.forEach((p) => p.close(true));
  });
  const repositionPopovers = () => popovers.forEach((p) => { if (p.tip.classList.contains('open')) p.place(); });
  window.addEventListener('resize', repositionPopovers);
  document.addEventListener('scroll', repositionPopovers, true);
  syncs.push(repositionPopovers);

  const chance = (all) => {
    const box = el('div', 'u-pk-wrap');
    if (all) add(box, slider('Все комплексы', $('smPkAll'), $('smPkAllVal'), { about: PK_RULE }));
    [['arrow-3', 'Хец-3'], ['arrow-2', 'Хец-2'], ['davids-sling', 'Праща Давида'], ['iron-dome', 'Железный купол']].forEach(([id, ru]) => {
      const src = document.querySelector(`[data-pk-sys="${id}"]`);
      const row = slider(ru, src, document.querySelector(`[data-pk-val="${id}"]`), { color: COLORS[id], about: PK_RULE });
      const infoBtn = el('button', 'u-pk-info-btn', 'i');
      infoBtn.type = 'button';
      infoBtn.style.setProperty('--c', COLORS[id]);
      text(infoBtn, 'Расчёт шанса перехвата', 'aria-label');
      const tip = el('div', 'u-pk-tip');
      tip.style.setProperty('--c', COLORS[id]);
      const ruleEl = span(PK_RULE, 'u-pk-tip-rule', 'div');
      const grid = el('div', 'u-pk-tip-grid');
      add(tip, ruleEl, grid);
      const updateTip = () => {
        const pct = src ? Number(src.value) : 100;
        const calc = window.calcInterceptChance;
        grid.textContent = '';
        (PK_ROWS[id] || []).forEach(([k, lbl], idx) => {
          if (idx > 0) add(grid, el('span', 'u-pk-sep', '|'));
          const item = el('span', k ? 'u-pk-item' : 'u-pk-item u-pk-na');
          const v = k && calc ? `${calc(id, k, pct)}%` : t('не перехватывает');
          add(item, el('span', 'u-pk-k', `${t(lbl)}: `), el('b', 'u-pk-v', v));
          add(grid, item);
        });
      };
      attachPopover(infoBtn, tip, updateTip, box);
      row.appendChild(infoBtn);
      syncs.push(updateTip);
      add(box, row);
    });
    return box;
  };

  const amb = window.AmbientSettings;
  const ambVolume = amb && {
    get value() { return String(amb.volume); }, set value(v) { amb.setVolume(v); }, min: '0', max: '100', step: '1'
  };
  const ambRows = () => (amb ? [
    toggle('Атмосфера / Шум ветра', () => amb.on, () => { amb.setOn(!amb.on); if (amb.on) engine._ensureRocketAudio(); },
      'Тихий шум воздуха: лёгкий бриз у земли, ветер на высоте, тишина в космосе. Пуски и взрывы его приглушают.'),
    slider('Громкость ветра', ambVolume, () => `${amb.volume}%`)
  ] : []);

  // ==================== ЛЕВАЯ КОЛОНКА И РАЗДЕЛЫ ====================
  const ui = el('div', 'u-root');
  viewport.insertBefore(ui, $('stageFollowBtn')); // сразу в документ: переносимые узлы должны находиться по id
  const rail = text(el('nav', 'u-rail'), 'Разделы', 'aria-label');
  add(rail, el('div', 'u-mark', ico('sh')));
  const panels = {};
  let current = null;
  function openPanel(key) {
    current = key && key !== current ? key : null;
    Object.entries(panels).forEach(([k, p]) => {
      p.box.hidden = k !== current;
      p.btn.classList.toggle('on', k === current);
      p.btn.setAttribute('aria-expanded', String(k === current));
    });
    sync();
  }
  const section = (key, icon, ru, title, kids, opt = {}) => {
    const btn = el('button', 'u-rail-btn', ico(icon));
    add(btn, span(ru));
    btn.addEventListener('click', () => openPanel(key));
    const box = text(el('section', `u-panel u-glass${opt.low ? ' low' : ''}`), title, 'aria-label');
    if (opt.width) box.style.width = `${opt.width}px`;
    box.hidden = true;
    const head = add(el('div', 'u-title'), span(title, '', 'b'));
    if (opt.note) add(head, opt.note);
    const scroll = add(el('div', 'u-scroll'), ...kids);
    add(box, head, scroll);
    if (box.querySelector('.u-has-hint')) add(box, hintCard(box));
    panels[key] = { box, btn };
    add(ui, box);
    return btn;
  };
  const pair = (...b) => add(el('div', 'u-pair'), ...b);

  const ZONE_LEGEND = [
    ['#ef4444', 'Красный', ['Хец-3', 'Хец-2', 'Праща Давида', 'Железный купол']],
    ['#f59e0b', 'Оранжевый', ['Хец-2', 'Праща Давида', 'Железный купол']],
    ['#a78bfa', 'Фиолетовый', ['Праща Давида', 'Железный купол']],
    ['#38bdf8', 'Синий', ['Железный купол']]
  ];
  const defenseZonesControl = () => {
    const wrap = el('div', 'u-zone-wrap');
    const row = el('div', 'u-zone-row');
    const sw = toggle('Зоны обороны', () => !!engine.showDefenseZones, () => engine.setShowDefenseZones(!engine.showDefenseZones),
      'Полупрозрачные зоны приоритета ПВО на карте (красная, оранжевая, фиолетовая, синяя).');
    const infoBtn = el('button', 'u-pk-info-btn', 'i');
    infoBtn.type = 'button';
    text(infoBtn, 'Легенда зон обороны', 'aria-label');
    const tip = el('div', 'u-pk-tip');
    const list = el('div', 'u-zone-legend');
    const renderLegend = () => {
      list.textContent = '';
      ZONE_LEGEND.forEach(([col, nameRu, sysArr]) => {
        const line = el('div', 'u-zone-line');
        const dot = el('span', 'u-zone-dot');
        dot.style.background = col;
        const txt = el('span', '', `${t(nameRu)}: ${sysArr.map((s) => t(s)).join(' → ')}`);
        add(line, dot, txt);
        add(list, line);
      });
      add(list, el('div', 'u-zone-note', t('Железный купол не работает по БЧ (Шахаб-3 / Гадр).')));
      add(list, el('div', 'u-zone-note', t('По БПЛА первым стреляет Железный купол, Праща Давида в запасе.')));
    };
    add(tip, list);
    attachPopover(infoBtn, tip, renderLegend, wrap);
    syncs.push(renderLegend);
    add(row, sw, infoBtn);
    add(wrap, row);
    return wrap;
  };

  // --- Слои
  add(rail, section('layers', 'lay', 'Слои', 'Слои', [mapStyle(), caption('Время суток'), dayMode(), caption('Природа'), layer('atmo'), layer('clouds2'), layer('clouds'), cloudCover(), layer('haze'), layer('terrain'),
    caption('Обстановка'), layer('borders'), layer('domes'), defenseZonesControl(), layer('trails'), layer('labels'), caption('Отметки'), layer('dots'), layer('debris')], { width: 268 }));

  // --- ПВО: готовый список и карточка комплекса из прежней левой панели
  const defCount = el('span', 'u-dim');
  const allOff = button('Выключить все', '', press('btnToggleAllDef'));
  syncs.push(() => {
    const on = engine.systems.filter((s) => engine.visibleLayers[s.id]).length, n = engine.systems.length;
    set(defCount, n ? (isEn() ? `${on} of ${n} on` : `${on} из ${n} включены`) : '');
    set(allOff, t(on || !n ? 'Выключить все' : 'Включить все'));
    allOff.disabled = !n;
    noDefense.hidden = !!n;
  });
  const noDefense = span('Батарей пока нет. Поставьте первую на карту.', 'u-empty', 'div');
  const defList = $('defenseListView');
  const defExtra = add(el('div'), pair(button('Поставить ПВО', 'main', press('btnAddDefense')), allOff), $('addDefensePicker'), caption('Шанс перехвата'), chance(),
    toggle('Метки батарей на карте', () => engine.showBatteryMarkers, press('btnMarkBatteries'), 'Яркие значки над всеми батареями ПВО.'));
  add(defList, noDefense, defExtra);
  const tabDefense = $('tabDefense');
  add(rail, section('defense', 'sh', 'ПВО', 'Батареи ПВО', [tabDefense], { width: 330, note: defCount }));
  // в строке списка сверху название, под ним место (порядок строк тот же, что в app.js)
  const layerList = $('layerList');
  const placeNames = () => {
    const sorted = [...engine.systems].sort((a, b) => (b.tier || 0) - (a.tier || 0) || (!!a.isCustom === !!b.isCustom ? 0 : a.isCustom ? 1 : -1));
    layerList.querySelectorAll('.layer-item').forEach((row, i) => {
      if (!sorted[i]) return;
      const [name, place] = sorted[i].name.split(' · ');
      set(row.querySelector('.layer-title'), tr(name));
      if (place) set(row.querySelector('.layer-meta'), tr(place));
    });
  };
  new MutationObserver(placeNames).observe(layerList, { childList: true });
  placeNames();

  // --- Угрозы: готовый список пусковых и их карточки
  const noThreats = span('Пусковых пока нет. Поставьте первую на карту.', 'u-empty', 'div');
  syncs.push(() => { noThreats.hidden = $('launcherEditorList').childElementCount > 0; });
  const tabLaunchers = $('tabLaunchers');
  add(tabLaunchers, noThreats, pair(button('Новая пусковая', 'main', press('btnAddThreat'))), $('addThreatPicker'),
    toggle('Метки пусковых на карте', () => engine.showThreatLauncherMarkers, press('btnMarkThreatLaunchers'), 'Яркие значки над всеми пусковыми установками.'));
  add(rail, section('threats', 'th', 'Угрозы', 'Пусковые установки', [tabLaunchers], { width: 330 }));

  // --- Сценарии и готовые ролики
  const SCENARIOS = [
    ['sync-april-2024', 'Синхронный удар', 'апрель 2024', '14 БПЛА, 6 крылатых ракет, 7 «Гадр» и 5 «Шахаб-3» подходят одновременно.'],
    ['ballistic-oct-2024', 'Баллистическая перегрузка', 'октябрь 2024', '10 «Шахаб-3» и 12 «Гадр» летят из трёх точек Ирана. Ракет «Хец-3» на всех не хватит, остальных встречает «Праща Давида».'],
    ['two-fronts-2024', 'Два фронта', 'осень 2024', 'С востока 4 «Гадр», 2 «Шахаб-3» и 4 крылатые ракеты, с севера 25 ракет РСЗО и 4 БПЛА.'],
    ['northern-barrage', 'Атака на север', 'Южный Ливан', '9 ракет РСЗО и 5 БПЛА летят из Южного Ливана по городам севера Израиля.'],
    ['bmc-handoff', 'Передача между эшелонами', 'проверка', '«Хец-3» выключается, и «Шахаб-3» должны сбить «Хец-2» или «Праща Давида».']
  ];
  const scList = el('div', 'u-sc-list');
  SCENARIOS.forEach(([id, name, when, about], n) => {
    const src = document.querySelector(`.scenario-launch-btn[data-scenario="${id}"]`);
    if (!src) return;
    const item = el('div', 'u-sc');
    const head = el('button', 'u-sc-head');
    add(head, add(el('span', 'u-sc-name'), span(name, '', 'b'), span(when, 'u-dim')), el('span', 'u-chev', ico('dn', true)));
    const open = (on) => { item.classList.toggle('open', on); head.setAttribute('aria-expanded', String(on)); };
    head.addEventListener('click', () => {
      const was = item.classList.contains('open');
      scList.querySelectorAll('.u-sc').forEach((x) => x.setOpen(false));
      open(!was);
    });
    item.setOpen = open;
    add(item, head, add(el('div', 'u-sc-body'), span(about, 'u-dim', 'div'), button('Запустить', 'main', () => { stopFilm(); openPanel(null); src.click(); })));
    open(n === 0);
    add(scList, item);
  });
  const filmOn = () => !!(engine.powerRunning || (engine.power4 && engine.power4.active));
  function stopFilm() {
    if (engine.powerRunning) engine.stopPower('user');
    else if (engine.power4 && engine.power4.active) engine.clearSimulation();
  }
  const films = el('div', 'u-films');
  [['1', 'Power 1', '«Шахаб-3» против «Хец-3»'], ['2', 'Power 2', '«Гадр» против «Хец-2»'], ['3', 'Power 3', 'РСЗО против «Железного купола»'],
    ['4', 'Power 4', 'Хайфа, дневной залп'], ['5', 'Power 5', 'Залп и перехваты'], ['6', 'Power 6', '«Шахаб-3» без перехвата'], ['t', 'Трейлер', 'Шесть глав, все системы']].forEach(([id, name, about]) => {
    const src = id === 't' ? $('btnTrailer') : document.querySelector(`.power-opt[data-power="${id}"]`);
    if (!src) return;
    const b = el('button', 'u-film');
    const head = el('span', 'u-film-head', ico('pl', true));
    add(b, add(head, span(name, '', 'b')), span(about, 'u-dim'));
    b.addEventListener('click', () => { stopFilm(); openPanel(null); src.click(); });
    add(films, b);
  });
  add(rail, section('scenarios', 'sc', 'Сценарии', 'Сценарии', [caption('Боевые сценарии'), scList, caption('Готовые ролики'), films,
    pair(button('Очистить небо', '', () => clearSky()), button('Сбросить счёт', '', press('btnResetStats')))], { width: 340 }));

  // --- Кино: место для будущих записей
  add(rail, section('cinema', 'ci', 'Кино', 'Кино', [add(el('div', 'u-blank'), el('span', 'u-blank-ico', ico('ci')), span('Пока пусто', '', 'b'),
    span('Здесь будут фильмы, которые вы запишете сами.', 'u-dim'))]));

  // --- Камера
  const cam = (key) => document.querySelector(`#smCamBlock [data-cam-key="${key}"]`);
  const camSlider = (ru, key) => slider(ru, cam(key), document.querySelector(`[data-cam-val="${key}"]`));
  const camCheck = (ru, key, about) => toggle(ru, () => cam(key).checked, () => cam(key).click(), about);
  const preset = (k) => document.querySelector(`.cam-btn[data-preset="${k}"]`);
  add(rail, section('camera', 'cam', 'Камера', 'Камера', [
    segment('Вид', [['iso', 'Обзор'], ['top', 'Сверху']], () => (preset('top').classList.contains('active') ? 'top' : preset('iso').classList.contains('active') ? 'iso' : ''), (k) => preset(k).click()),
    toggle('Вращение вокруг точки', () => engine.getCameraControls().orbitDrag, () => engine.setCameraControls({ orbitDrag: !engine.getCameraControls().orbitDrag }), 'Включено: мышь двигает камеру по кругу вокруг того, на что вы смотрите. Выключено: камера стоит на месте и только поворачивается.'),
    toggle('Подлетать к пусковой', () => engine.autoFlyToLauncher, press('btnAutoFly'), 'При каждом пуске камера сама перелетает к пусковой установке.'),
    engine.filmGrain && caption('Картинка'), grain(),
    caption('Чувствительность'), camSlider('Осмотр', 'lookSensitivity'), camSlider('Движение', 'moveSensitivity'), camSlider('Зум', 'zoomSensitivity'), camSlider('Плавность', 'damping'),
    camCheck('Инверсия по горизонтали', 'invertLookX', 'Камера поворачивается в обратную сторону при движении мыши влево и вправо.'),
    camCheck('Инверсия по вертикали', 'invertLookY', 'Камера поворачивается в обратную сторону при движении мыши вверх и вниз.'),
    pair(button('Чистый экран', '', press('btnToggleHud')), button('Сбросить', '', press('btnCamReset')))]));

  add(rail, el('div', 'u-gap'));

  // --- Звук
  const soundOn = toggle('Звук включён', () => engine.soundEnabled, press('btnSound'));
  add(rail, section('sound', 'so', 'Звук', 'Звук', [volumeRow('so'), soundOn, soundDelay(), ...ambRows(), caption('Проверить взрыв на расстоянии'),
    pair(...[['0.3', '0.3 км'], ['1.5', '1.5 км'], ['5', '5 км'], ['12', '12 км']].map(([km, ru]) => button(ru, '', () => window.testInterceptSound(Number(km)))))], { low: true, width: 304 }));
  let soundIcon = '';
  syncs.push(() => {
    const n = engine.soundEnabled && Number(volume.value) > 0 ? 'so' : 'mute';
    if (n !== soundIcon) panels.sound.btn.querySelector('svg').innerHTML = ICONS[(soundIcon = n)];
  });

  // --- Справка
  const step = (n, ru) => add(el('div', 'u-step'), el('b', '', String(n)), span(ru));
  const keys = (ru, ...k) => {
    const box = el('span', 'u-keys');
    k.forEach((x) => add(box, EN[x] ? span(x, '', 'kbd') : el('kbd', '', x)));
    return add(el('div', 'u-row'), span(ru), box);
  };
  add(rail, section('help', 'q', 'Справка', 'Справка', [step(1, 'Выберите угрозу внизу и нажмите «Пуск».'), step(2, 'Следите за перехватом, замедлите время справа вверху.'),
    step(3, 'Поставьте свои батареи в разделе «ПВО».'), caption('Управление'), keys('Полёт', 'W A S D'), keys('Ниже и выше', 'Q', 'E'), keys('Осмотр', 'Левая кнопка мыши'),
    keys('Сдвиг карты', 'Правая кнопка мыши'), keys('Приближение', 'Колесо'), keys('Обзор и вид сверху', '1', '2'), keys('Пауза', 'Пробел'), keys('Шлейфы', 'T'),
    keys('Следить за ступенью ракеты', 'B'), keys('Чистый экран', 'H'), keys('Отмена', 'Esc')], { low: true, width: 344 }));

  const menuBtn = el('button', 'u-rail-btn', ico('se'));
  add(menuBtn, span('Меню'));
  menuBtn.addEventListener('click', () => { openPanel(null); $('btnOpenMenu').click(); });
  const langButton = () => {
    const b = text(el('button', 'u-lang', '<b>RU</b><i>/</i><b>EN</b>'), 'Язык: русский или английский', 'aria-label');
    b.addEventListener('click', () => window.setLanguage(isEn() ? 'ru' : 'en'));
    syncs.push(() => { b.children[0].className = isEn() ? '' : 'on'; b.children[2].className = isEn() ? 'on' : ''; });
    return b;
  };
  add(rail, menuBtn, langButton());

  // ==================== ВРЕМЯ И СЧЁТ ====================
  const right = el('div', 'u-right');
  const timeBox = el('div', 'u-time u-glass');
  const stats = el('div', 'u-stats');
  const stat = (ru, id) => {
    const v = el('b', 'u-num');
    syncs.push(() => set(v, $(id).textContent));
    return add(el('div'), span(ru, 'u-dim'), v);
  };
  add(stats, stat('Запущено', 'statLaunched'), stat('Сбито', 'statIntercepted'), stat('Прорвалось', 'statMissed'), stat('КПД', 'statEfficiency'));
  // Кнопки скорости прежние: app.js сам отмечает нажатую, в том числе после автоматического замедления
  const speed = (v, ru) => {
    const b = document.querySelector(`.time-btn[data-timescale="${v}"]`);
    b.className = `time-btn u-speed${b.classList.contains('active') ? ' active' : ''}`;
    b.removeAttribute('title');
    if (ru) { b.textContent = ''; add(b, el('b', 'u-num', `${v}×`), span(ru)); }
    return b;
  };
  const pauseBtn = speed(0);
  pauseBtn.innerHTML = ico('pa', true);
  pauseBtn.classList.add('u-pause');
  text(pauseBtn, 'Пауза', 'aria-label');
  add(timeBox, stats, add(el('div', 'u-speeds'), speed(0.1, 'Медленно'), speed(0.5, 'Замедлить'), speed(1, 'Обычно'), pauseBtn),
    add(el('div', 'u-fast'), span('Ускорить', 'u-dim'), speed(5), speed(10), speed(50), speed(100)),
    toggle('Замедлять при перехвате', () => engine.cinematicIntercept, press('btnSlowMo')), grain());

  // ==================== ЦЕЛИ И ЖУРНАЛ ====================
  const fight = el('div', 'u-fight u-glass');
  const fightHead = el('div', 'u-fight-head');
  const fightBody = el('div', 'u-fight-body');
  let tab = 'targets', opened = false, touched = false;
  const tabBtn = (key, ru) => {
    const n = el('span', 'u-num');
    const b = add(el('button', 'u-tab'), span(ru), n);
    b.addEventListener('click', () => { opened = !(opened && tab === key); tab = key; touched = true; sync(); });
    syncs.push(() => {
      b.setAttribute('aria-pressed', String(opened && tab === key));
      set(n, String(key === 'targets' ? live : log.length));
    });
    return b;
  };
  let live = 0, log = [];
  const fold = text(el('button', 'u-fold', ico('dn', true)), 'Свернуть или развернуть', 'aria-label');
  fold.addEventListener('click', () => { opened = !opened; touched = true; sync(); });

  const targetsPane = el('div', 'u-pane'), logPane = el('div', 'u-pane');
  const targetList = el('div', 'u-targets');
  const noTargets = span('Сейчас в небе пусто.', 'u-empty', 'div');
  const specCard = $('specCard');
  const release = button('Отпустить камеру', 'u-release', () => engine.unfollowThreat());
  const foot = (ru, id, act) => {
    const v = el('b', 'u-num');
    syncs.push(() => set(v, $(id).textContent));
    return add(el('div', 'u-foot'), add(el('span'), span(ru, 'u-dim'), v), act);
  };
  const clearSky = () => { $('btnClearSkyQuick').click(); log = []; drawLog(); sync(); };
  add(targetsPane, add(el('div', 'u-scroll'), noTargets, targetList, specCard, release), foot('Шанс прорыва', 'statBreakthrough', button('Очистить небо', 'plain', clearSky)));
  const logList = el('div', 'u-log u-scroll');
  add(logPane, logList, foot('Перехватчиков', 'statInterceptors', button('Очистить журнал', 'plain', () => { log = []; drawLog(); sync(); })));
  add(fight, add(fightHead, tabBtn('targets', 'Цели'), tabBtn('log', 'Журнал боя'), fold), add(fightBody, targetsPane, logPane));
  syncs.push(() => {
    fight.classList.toggle('open', opened);
    fold.setAttribute('aria-expanded', String(opened));
    fightBody.hidden = !opened;
    targetsPane.hidden = tab !== 'targets';
    logPane.hidden = tab !== 'log';
    noTargets.hidden = targetList.childElementCount > 0;
    release.hidden = specCard.style.display === 'none';
    // пока журнал не на экране, важные события приходят всплывающими уведомлениями (логика app.js)
    body.classList.toggle('right-collapsed', !(opened && tab === 'log'));
  });

  const groups = new Map();
  function drawTargets(list) {
    const now = new Map();
    list.forEach((x) => {
      const key = `${x.kind}:${x.label}`;
      if (!now.has(key)) now.set(key, { label: x.label, color: x.color, ids: [], focused: false });
      const g = now.get(key);
      g.ids.push(x.id);
      if (x.focused) g.focused = true;
    });
    groups.forEach((g, key) => { if (!now.has(key)) { g.row.remove(); groups.delete(key); } });
    now.forEach((g, key) => {
      let o = groups.get(key);
      if (!o) {
        o = { row: el('button', 'u-target', '<i></i><span></span><span class="u-num u-dim"></span><em></em>') };
        o.row.addEventListener('click', () => (o.focused ? engine.unfollowThreat() : engine.followThreat(o.ids[0])));
        o.row.firstChild.style.background = g.color;
        groups.set(key, o);
        add(targetList, o.row);
      }
      o.ids = g.ids;
      o.focused = g.focused;
      const [, name, count, act] = o.row.children;
      set(name, short(clean(g.label)));
      set(count, g.ids.length > 1 ? `×${g.ids.length}` : '');
      set(act, t(g.focused ? 'Камера следит' : 'Следить'));
      o.row.classList.toggle('on', g.focused);
    });
  }
  const cb = engine.callbacks;
  const appThreats = cb.onThreatsChange;
  cb.onThreatsChange = (list) => {
    appThreats(list);
    const n = list.filter((x) => x.kind === 'threat').length;
    if (n && !live && !touched) opened = true; // первый пуск сам открывает список целей
    live = n;
    drawTargets(list);
    // значки перед подписями в карточке цели не нужны: строки и так подписаны
    specCard.querySelectorAll('.spec-cell-label, .spec-name').forEach((n2) => {
      const s = tr(n2.textContent).replace(/^[^\p{L}\d]+/u, '');
      if (s !== n2.textContent) n2.textContent = s;
    });
    sync();
  };

  const clean = (s) => String(s || '').replace(/^[^\p{L}\d«]+/u, '').trim();
  // название цели без пояснения в скобках: «Шахаб-3 (космос)»
const short = (s) => (s === 'БПЛА' ? t(s) : tr(s)).replace(/ \((?:космос|атм\.|exo|endo)\)$/i, '');
  const capital = (s) => (/^(ХЕЦ|СТАННЕР)/.test(s) ? t(s[0] + s.slice(1).toLowerCase()) : s);
  // заголовки событий движка, их тон и подпись; четвёртое поле заменяет пояснение, где оно говорит о прежних кнопках
  const EVENTS = [
    [/^ПРОМАХ · (.+)$/, 'warn', 'Промах'],
    [/^БОЕКОМПЛЕКТ ИСЧЕРПАН \[(.+)\]$/, 'warn', 'Ракеты кончились', 'Следующие цели берут другие батареи.'],
    [/^ОТДЕЛЕНИЕ СТУПЕНИ \[(.+)\]$/, 'note', 'Отделилась ступень'],
    [/^(ХЕЦ-[23]) · ОТДЕЛЕНИЕ 1-Й СТУПЕНИ$/, 'note', 'Отделилась первая ступень'],
    [/^(ХЕЦ-3) · KILL VEHICLE В КОСМОСЕ$/, 'note', 'Боевая часть в космосе'],
    [/^(СТАННЕР) · ОТДЕЛЕНИЕ УСКОРИТЕЛЯ$/, 'note', 'Отделился ускоритель'],
    [/^(ХЕЦ-2) · ТОПЛИВО ВЫРАБОТАНО$/, 'note', 'Топливо кончилось'],
    [/^(ХЕЦ-2) · НЕКОНТАКТНЫЙ ПОДРЫВ$/, 'note', 'Подрыв рядом с целью'],
    [/^СТУПЕНЬ СГОРЕЛА \[(.+)\]$/, 'note', 'Ступень сгорела'],
    [/^ФИЛЬТР ЖК · ПРОПУСК \[(.+)\]$/, 'note', 'Не опасна', 'Летит в пустое место, перехватчик не нужен.'],
    [/^ПАДЕНИЕ В ПУСТУЮ ЗОНУ$/, 'note', 'Упала в пустом месте'],
    [/^НЕТ ЦЕЛИ \[(.+)\]$/, 'warn', 'Нет цели', 'Укажите цель пусковой в разделе «Угрозы».'],
    [/^НЕТ ПУ \[(.+)\]$/, 'warn', 'Нет пусковой', 'Поставьте её в разделе «Угрозы».'],
    [/^Цель: (.+?)(?: \([^()]*\))?$/, 'note', 'Цель'],
    [/^ВНЕ ДАЛЬНОСТИ ПУ$/, 'warn', 'Слишком далеко'],
    [/^СЛИШКОМ БЛИЗКО$/, 'warn', 'Слишком близко'],
    [/^ЦЕЛЬ НАЗНАЧЕНА \[(.+)\]$/, 'note', 'Цель указана'],
    [/^(?:НОВАЯ ПУ:|Новая ПУ) (.+)$/, 'note', 'Новая пусковая'],
    [/^ПУ ПЕРЕМЕЩЕНА \[(.+)\]$/, 'note', 'Пусковая перенесена'],
    [/^ПУ УДАЛЕНА$/, 'note', 'Пусковая удалена'],
    [/^НОВАЯ БАТАРЕЯ ПВО$/, 'note', 'Новая батарея'],
    [/^ПВО ПЕРЕМЕЩЕНА$/, 'note', 'Батарея перенесена'],
    [/^БАТАРЕЯ СНЯТА$/, 'note', 'Батарея удалена'],
    [/^ШАБЛОН ЗАГРУЖЕН$/, 'note', 'Готовый шаблон', '4 батареи ПВО и 5 пусковых уже на карте'],
    [/^СЦЕНАРИЙ 1/, 'note', 'Синхронный удар', SCENARIOS[0][3]],
    [/^СЦЕНАРИЙ 2/, 'note', 'Баллистическая перегрузка', SCENARIOS[1][3]],
    [/^СЦЕНАРИЙ 3/, 'note', 'Два фронта', SCENARIOS[2][3]],
    [/^СЦЕНАРИЙ: АТАКА/, 'note', 'Атака на север', SCENARIOS[3][3]]
  ];
  function logLine(e) {
    const title = clean(e.title), detail = clean(e.detail);
    let m;
    if ((m = title.match(/^ПЕРЕХВАТ \[(.+)\]$/))) {
      const d = detail.match(/^(.*) \(([\d.,<>~ -]+) км\)$/);
      return ['ok', 'Перехват', d ? short(d[1]) : tr(detail), tr(m[1]) + (d ? `, ${t('высота {n} км', { n: d[2] })}` : '')];
    }
    if ((m = title.match(/^ПУСК \[(.+)\]$/))) {
      const d = detail.match(/через (\d+) с/);
      return ['go', 'Пуск', tr(m[1]), d ? t('Встреча с целью через {n} с', { n: d[1] }) : tr(detail)];
    }
    if ((m = title.match(/^ПРОРЫВ: (.+)$/))) return ['bad', 'Прорыв', short(m[1]), t('Попадание: {p}', { p: tr(detail.replace(/^Попадание: /, '')) })];
    if (/РАДИОГОРИЗОНТ/.test(title)) {
      const d = detail.match(/^Низковысотный (.+) обнаружен/);
      return ['warn', 'Внимание', d ? short(d[1]) : '', t('Обнаружен у самой границы')];
    }
    if ((m = title.match(/^ПЕРЕДАЧА ЦЕЛИ \(BMC\) \[(.+)\]$/))) {
      const d = detail.match(/^«(.+?)» передана/);
      return ['warn', 'Передача цели', d ? short(d[1]) : '', m[1].split(' → ').map(tr).join(' → ')];
    }
    for (const [re, kind, ru, more] of EVENTS) {
      if ((m = title.match(re))) return [kind, ru, m[1] ? short(capital(m[1])) : '', more ? t(more) : tr(detail)];
    }
    return ['note', '', tr(title), tr(detail)];
  }
  function logRow(e) {
    const [kind, what, who, more] = logLine(e);
    const row = el('div', `u-log-row ${kind}`, '<div><span><b></b> <span></span></span><time class="u-num"></time></div><p></p>');
    row.querySelector('b').textContent = what ? t(what) : '';
    row.querySelector('span span').textContent = who;
    row.querySelector('time').textContent = e.time;
    row.querySelector('p').textContent = more;
    return row;
  }
  function drawLog() {
    logList.textContent = '';
    if (!log.length) logList.appendChild(el('div', 'u-empty', t('Здесь появятся пуски и перехваты.')));
    log.forEach((e) => logList.appendChild(logRow(e)));
  }
  const appScenario = cb.onScenarioState;
  cb.onScenarioState = (st) => {
    appScenario(st);
    if (st && st.active && st.name) set($('spName'), tr(st.name).replace(/ \([^()]*\)$/, '')); // дата уже есть в списке сценариев
  };
  const appLog = cb.onLog;
  cb.onLog = (e) => {
    const toasts = $('toastStack');
    let toast = toasts.lastElementChild;
    appLog(e);
    if (toasts.lastElementChild !== toast) toast = toasts.lastElementChild;
    else if (/^НЕТ ПУ/.test(e.title)) { // без пусковой «Пуск» ничего не делает: говорим почему, даже если журнал закрыт
      toast = toasts.appendChild(el('div', 'hud-toast'));
      while (toasts.children.length > 3) toasts.firstElementChild.remove();
      setTimeout(() => toast.remove(), 3200);
    } else toast = null;
    if (toast) {
      const [, what, who, more] = logLine(e);
      toast.textContent = [[what && t(what), who].filter(Boolean).join(': '), more].filter(Boolean).join('. ').replace(/\.$/, '');
    }
    log.unshift(e);
    if (log.length === 1) logList.textContent = '';
    logList.prepend(logRow(e));
    if (log.length > 100) { log.pop(); logList.lastElementChild.remove(); }
  };
  drawLog();
  add(right, timeBox, fight);

  // ==================== ПУСК ВНИЗУ ====================
  const THREATS = [
    ['drone', 'БПЛА', '#3fd6bd', '<path d="M35 12L13 3L8 3L11 12L8 21L13 21Z"/>'],
    ['rocket', 'РСЗО', '#4fb3e8', '<path d="M9 10.500H29L33 12L29 13.500H9ZM9 10.500L6 8V16L9 13.500Z"/>'],
    ['cruise', 'Крылатая', '#a994f0', '<path d="M6 10.500H30L35 12L30 13.500H6ZM17 10.500L13 3H16L23 10.500ZM17 13.500L13 21H16L23 13.500ZM8 10.500L5 7V17L8 13.500Z"/>'],
    ['ballisticMid', 'Гадр', '#eaa23c', '<path d="M7 9.500H25L35 12L25 14.500H7ZM11 9.500L5 6V18L11 14.500Z"/>'],
    ['ballisticSpace', 'Шахаб-3', '#ee7486', '<path d="M5 8.500H22L25 9.500L36 12L25 14.500L22 15.500H5ZM9 8.500L3 4.500V19.500L9 15.500Z"/>']
  ];
  const shape = (x) => `<svg class="u-shape" viewBox="2 0 36 24" fill="${x[2]}" aria-hidden="true">${x[3]}</svg>`;
  const dock = el('div', 'u-dock');
  let threat = THREATS[1], picking = false;
  const chips = el('div', 'u-chips u-glass');
  THREATS.forEach((x) => {
    const b = add(el('button', 'u-chip', shape(x)), span(x[1]));
    b.addEventListener('click', () => { threat = x; picking = false; sync(); });
    syncs.push(() => b.setAttribute('aria-pressed', String(threat === x)));
    add(chips, b);
  });
  const pick = text(el('button', 'u-pick'), 'Выбрать угрозу', 'aria-label');
  pick.addEventListener('click', () => { picking = !picking; sync(); });
  const multBtns = [...document.querySelectorAll('.mult-btn[data-launch-mult]')];
  const mult = text(el('button', 'u-mult u-num'), 'Сколько запускать за раз', 'aria-label');
  const multAt = () => Math.max(0, multBtns.findIndex((b) => b.classList.contains('active')));
  mult.addEventListener('click', () => { multBtns[(multAt() + 1) % multBtns.length].click(); sync(); });
  const launch = button('Пуск', 'main', () => { picking = false; document.querySelector(`.sim-btn[data-threat="${threat[0]}"]`).click(); sync(); });
  const salvo = button('Залп всех', 'plain', () => { picking = false; $('btnSalvo').click(); sync(); });
  let shown = '';
  syncs.push(() => {
    chips.hidden = !picking;
    pick.setAttribute('aria-expanded', String(picking));
    const key = threat[0] + isEn();
    if (key !== shown) { shown = key; pick.innerHTML = `${shape(threat)}<b>${t(threat[1])}</b>${ico('dn', true)}`; }
    set(mult, `×${multBtns[multAt()].dataset.launchMult}`);
  });
  const strip = $('scenarioProgressStrip');
  strip.classList.add('u-glass');
  const exit = $('btnExitScenario');
  exit.className = 'u-btn plain';
  text(exit, 'Выйти из сценария');
  // отчёт закрыт, сценарий окончен: возвращаем кнопки пуска без лишнего «Выйти из сценария»
  const report = $('aarModal');
  new MutationObserver(() => {
    if (report.style.display === 'none' && body.classList.contains('scenario-active')) exit.click();
  }).observe(report, { attributes: true, attributeFilter: ['style'] });
  add(dock, strip, chips, add(el('div', 'u-launch u-glass'), pick, mult, launch, salvo));

  const film = add(el('div', 'u-playing u-glass'), span('Идёт ролик'), button('Остановить', '', () => { stopFilm(); sync(); }));
  syncs.push(() => { film.hidden = !filmOn(); });
  add(ui, rail, right, dock, film);

  // ==================== МЕНЮ ПО ЦЕНТРУ ====================
  const oldMenu = $('startMenuOverlay');
  const veil = el('div', 'u-veil');
  const menu = text(el('div', 'u-menu'), 'Настройка симуляции', 'aria-label');
  menu.setAttribute('role', 'dialog');
  menu.setAttribute('aria-modal', 'true');
  let started = false, mode = 'with';
  const cards = el('div', 'u-modes');
  [['with', 'sh', 'Готовый шаблон', '4 батареи ПВО и 5 пусковых уже на карте'], ['empty', 'plus', 'Чистая карта', 'Всё расставляете сами']].forEach(([key, icon, name, about]) => {
    const b = add(el('button', 'u-mode', ico(icon)), add(el('span'), span(name, '', 'b'), span(about, 'u-dim')));
    b.addEventListener('click', () => { mode = key; sync(); });
    syncs.push(() => b.setAttribute('aria-pressed', String(mode === key)));
    add(cards, b);
  });
  const leaveMenu = () => {
    // btnStartSim применяет галочки прежнего меню: сначала приводим их к тому, что включено на карте
    $('smToggleAtmo').checked = engine.showAtmosphere;
    $('smToggleTerrain').checked = engine.showTerrain3D;
    $('smToggleBorders').checked = engine.showBorders;
    $('btnStartSim').click();
    started = true;
  };
  const closeMenu = () => {
    // выбор карты действует только по кнопке начала: «Продолжить» ничего не расставляет
    document.querySelector('[data-start-template="empty"]').click();
    leaveMenu();
  };
  const startSim = () => {
    if (started) {
      stopFilm();
      engine.clearSimulation();
      engine.resetStats();
      [...engine.systems].forEach((s) => engine.removeDefenseSystem(s.id));
      engine.getAllThreatLaunchers().forEach((l) => engine.removeThreatLauncher(l.id));
      log = [];
      drawLog();
    }
    document.querySelector(`[data-start-template="${mode}"]`).click();
    leaveMenu();
  };
  const resume = button('Продолжить', '', closeMenu);
  const start = button('Начать симуляцию', 'main', startSim);
  const x = text(el('button', 'u-x', ico('x')), 'Закрыть', 'aria-label');
  x.addEventListener('click', closeMenu);
  syncs.push(() => {
    resume.hidden = x.hidden = !started;
    set(start, t(started ? 'Начать заново' : 'Начать симуляцию'));
  });
  const colMap = add(el('div'), span('Карта и слои', 'u-h', 'b'), mapStyle(), dayMode(),
    add(el('div', 'u-grid2'), ...['atmo', 'borders', 'clouds2', 'clouds', 'domes', 'haze', 'trails', 'terrain', 'dots', 'debris', 'labels'].map(layer)), defenseZonesControl(), cloudCover(), grain());
  const colSound = add(el('div'), span('Звук', 'u-h', 'b'), volumeRow(), soundDelay(), ...ambRows(), span('Шанс перехвата', 'u-h', 'b'), chance(true));
  add(menu, add(el('div', 'u-menu-head'), add(el('div'), span('Настройка симуляции', '', 'h2'), span('Изменения сразу видны на карте за окном', 'u-dim')), add(el('div', 'u-menu-tools'), langButton(), x)),
    add(el('div', 'u-menu-scroll'), cards, add(el('div', 'u-cols'), colMap, colSound)), hintCard(menu), add(el('div', 'u-menu-foot'), resume, start));
  add(veil, menu);
  const showMenu = () => {
    const on = oldMenu.style.display !== 'none';
    if (on === !veil.hidden) return;
    veil.hidden = !on;
    // пока меню открыто, кнопки под ним не нажимаются и с клавиатуры
    ui.inert = on;
    if (!on && document.activeElement && menu.contains(document.activeElement)) document.activeElement.blur();
  };
  veil.hidden = true;
  new MutationObserver(showMenu).observe(oldMenu, { attributes: true, attributeFilter: ['style'] });

  // ==================== ОБЩЕЕ ====================
  function sync() { syncs.forEach((f) => f()); }
  viewport.appendChild(veil);
  // ==================== ЧИСТЫЙ ЭКРАН (H) ====================
  // Кнопка возврата маленькая и спрятана за правый край, выдвигается стрелкой; сама стрелка гаснет, когда мышь не двигают.
  const restore = $('btnRestoreHud');
  const peek = el('div', 'u-peek');
  const arrow = text(el('button', 'u-peek-arrow'), 'Выдвинуть или спрятать кнопку интерфейса', 'aria-label');
  const slot = add(el('div', 'u-peek-slot'), restore);
  add(peek, arrow, slot);
  viewport.appendChild(peek);
  let peekOpen = false, peekTimer = 0;
  const wake = () => {
    peek.classList.remove('idle');
    clearTimeout(peekTimer);
    peekTimer = setTimeout(() => { if (!peekOpen) peek.classList.add('idle'); }, 2000);
  };
  const drawPeek = () => {
    // во время роликов app.js прячет кнопку возврата: тогда нет и стрелки
    const on = body.classList.contains('hud-hidden') && !body.classList.contains('trailer-active') && restore.style.display !== 'none';
    if (!on) peekOpen = false;
    if (on && peek.hidden) wake();
    peek.hidden = !on;
    peek.classList.toggle('open', peekOpen);
    body.classList.toggle('hud-peek', peekOpen); // вместе с кнопкой показываем и подпись об источниках карты
    slot.inert = !peekOpen;
    arrow.setAttribute('aria-expanded', String(peekOpen));
    set(arrow, peekOpen ? '›' : '‹');
  };
  arrow.addEventListener('click', () => { peekOpen = !peekOpen; drawPeek(); wake(); arrow.blur(); });
  peek.hidden = true;
  document.addEventListener('pointermove', () => { if (!peek.hidden) wake(); });
  new MutationObserver(drawPeek).observe(body, { attributes: true, attributeFilter: ['class'] });
  new MutationObserver(drawPeek).observe(restore, { attributes: true, attributeFilter: ['style'] });
  drawPeek();

  // Подписи внутри самой 3D-сцены (названия, метки целей и батарей) на чистом экране не рисуются.
  // Прячем их только на время кадра: настройки «Подписи» и «Метки» не меняются.
  const rawRender = engine.renderer.render.bind(engine.renderer);
  const masked = [];
  const mask = (o) => { if (o && o.visible) { o.visible = false; masked.push(o); } };
  const maskLabel = (o) => { if (o.isSprite && o.userData.label) mask(o); };
  engine.renderer.render = (scene, camera) => {
    if (scene !== engine.scene || !body.classList.contains('hud-hidden')) return rawRender(scene, camera);
    mask(engine.labelGroup5);
    mask(engine.dynamicLabelGroup);
    scene.traverseVisible(maskLabel);
    try {
      rawRender(scene, camera);
    } finally {
      for (let i = 0; i < masked.length; i++) masked[i].visible = true;
      masked.length = 0;
    }
  };

  showMenu();

  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Escape') return;
    if (!veil.hidden) { if (started) closeMenu(); e.stopImmediatePropagation(); return; }
    if (report.style.display !== 'none') { $('btnAarClose').click(); e.stopImmediatePropagation(); return; }
    if (picking) { picking = false; sync(); }
    // Esc закрывает открытый раздел; расстановку на карте и ролики отменяет app.js, это важнее
    else if (current && !engine.placementMode && !engine.trailerRunning && !filmOn()) { openPanel(null); e.stopImmediatePropagation(); }
  }, true);
  // щелчок мышью не оставляет фокус на кнопке или ползунке: иначе клавиши полёта и пробел попадали бы в них
  document.addEventListener('pointerup', (e) => {
    if (e.pointerType !== 'mouse') return;
    const a = document.activeElement;
    if (a && (ui.contains(a) || veil.contains(a) || peek.contains(a))) setTimeout(() => a.blur(), 0);
  });
  document.addEventListener('pointerdown', (e) => { if (picking && !dock.contains(e.target)) { picking = false; sync(); } });
  document.querySelectorAll('[data-place-threat], [data-place-type]').forEach((b) => b.addEventListener('click', sync));
  if (window.i18n && window.i18n.onChange) {
    window.i18n.onChange(() => {
      labels.forEach(([n, ru, attr]) => { if (attr) n.setAttribute(attr, t(ru)); else set(n, t(ru)); });
      placeNames();
      drawLog();
      sync();
    });
  }
  // состояние меняют и клавиши, и сценарии, и ролики: сверяемся с движком, а не со своими нажатиями
  setInterval(() => { if (!document.hidden) sync(); }, 300);
  sync();
})();
