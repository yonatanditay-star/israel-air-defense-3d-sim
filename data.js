// Точные параметры ПВО/ПРО Израиля и Web Mercator проекция для совмещения с реальной картой
window.MAP_CENTER = { lat: 32.085, lon: 34.781 }; // Тель-Авив

// 1 реальный км = 0.25 мировых единиц (честный масштаб 1:1 по дальности и высоте!)
window.KM_TO_UNITS = 0.25;

(function () {
  const EARTH_RADIUS_KM = 6378.137;
  const DEG2RAD = Math.PI / 180;
  const COS_CENTER = Math.cos(window.MAP_CENTER.lat * DEG2RAD);

  function mercatorY(lat) {
    const rad = Math.max(-85, Math.min(85, lat)) * DEG2RAD;
    return Math.log(Math.tan(Math.PI / 4 + rad / 2));
  }

  const CENTER_MERC_Y = mercatorY(window.MAP_CENTER.lat);

  // Точное преобразование (lat, lon) -> (x, z) в мировых единицах,
  // калиброванное так, чтобы в районе Израиля 1 км = KM_TO_UNITS и тайлы карты ложились пиксель-в-пиксель
  window.latLonToXZ = function (lat, lon) {
    const xKm = (lon - window.MAP_CENTER.lon) * DEG2RAD * EARTH_RADIUS_KM * COS_CENTER;
    const zKm = -(mercatorY(lat) - CENTER_MERC_Y) * EARTH_RADIUS_KM * COS_CENTER;
    return {
      x: xKm * window.KM_TO_UNITS,
      z: zKm * window.KM_TO_UNITS
    };
  };

  // Обратное преобразование (x, z) -> (lat, lon) для динамической подгрузки тайлов вокруг камеры
  window.xzToLatLon = function (x, z) {
    const xKm = x / window.KM_TO_UNITS;
    const zKm = z / window.KM_TO_UNITS;
    const lon = window.MAP_CENTER.lon + xKm / (DEG2RAD * EARTH_RADIUS_KM * COS_CENTER);
    const mercY = CENTER_MERC_Y - zKm / (EARTH_RADIUS_KM * COS_CENTER);
    const lat = (2 * Math.atan(Math.exp(mercY)) - Math.PI / 2) / DEG2RAD;
    return { lat, lon };
  };

  // Номер тайла (tx, ty) для заданных (lat, lon) и zoom
  window.latLonToTile = function (lat, lon, z) {
    const n = Math.pow(2, z);
    const tx = Math.floor(((lon + 180) / 360) * n);
    const rad = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
    const ty = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
    return { tx, ty };
  };

  // Границы тайла (z, tx, ty) в (lat, lon)
  window.tileToLatLonBounds = function (z, tx, ty) {
    const n = Math.pow(2, z);
    const lonLeft = (tx / n) * 360 - 180;
    const lonRight = ((tx + 1) / n) * 360 - 180;
    const latTop = (Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n))) * 180) / Math.PI;
    const latBottom = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + 1)) / n))) * 180) / Math.PI;
    return { latTop, latBottom, lonLeft, lonRight };
  };
})();

// 4 эшелона ПВО/ПРО Израиля. Дальности и высоты — рабочие зоны в игре: те же числа, что в правилах стрельбы _getDefenseChainForThreat (engine3d.js)
window.DEFENSE_SYSTEMS = [
  {
    id: 'iron-dome',
    name: 'Железный купол',
    hebrew: 'כיפת ברזל (Iron Dome)',
    tier: 1,
    tierLabel: '1-й эшелон · Ближний радиус',
    color: '#38bdf8',
    colorHex: 0x38bdf8,
    rangeKm: 70,
    rangeLabel: 'до 70 км',
    altitudeKm: 10,
    altitudeLabel: 'до 10 км',
    centerLatLon: [32.085, 34.781],
    interceptor: 'Ракета «Тамир» (Tamir)',
    speed: '~2.2 Маха',
    speedKmS: 0.75,
    costPerShot: '~$40 000 – $50 000',
    targets: ['Короткие ракеты', 'Миномётные мины', 'БПЛА', 'Крылатые ракеты'],
    manufacturer: 'Rafael / IAI (РЛС EL/M-2084)',
    status: 'В строю с 2011 года',
    description:
      'Мобильная всепогодная система ПВО с дальностью до 70 км и высотой перехвата до 10 км. Вычисляет точку падения за секунды и перехватывает только опасные цели.'
  },
  {
    id: 'davids-sling',
    name: 'Праща Давида',
    hebrew: 'קלע דוד (David\'s Sling)',
    tier: 3,
    tierLabel: '3-й эшелон · Средний радиус',
    color: '#a78bfa',
    colorHex: 0xa78bfa,
    rangeKm: 180,
    rangeLabel: 'до 180 км',
    altitudeKm: 25,
    altitudeLabel: 'до 25 км',
    centerLatLon: [32.085, 34.781],
    interceptor: 'Ракета «Станнер» (Stunner)',
    speed: '~7.5 Маха',
    speedKmS: 2.55,
    costPerShot: '~$1 000 000',
    targets: ['Тяжёлые ракеты', 'Крылатые ракеты', 'Самолёты', 'БР средней дальности'],
    manufacturer: 'Rafael / Raytheon',
    status: 'В строю с 2017 года',
    description:
      'Система среднего эшелона. В игре перехватывает крылатые ракеты на дальности до 180 км, баллистику и РСЗО до 75 км, на высоте до 25 км. Двухступенчатая ракета Stunner поражает цели прямым кинетическим ударом на скорости ~7.5 Маха.'
  },
  {
    id: 'arrow-2',
    name: 'Хец-2',
    hebrew: 'חץ 2 (Arrow 2)',
    tier: 4,
    tierLabel: '4-й эшелон · Верхняя атмосфера',
    color: '#f59e0b',
    colorHex: 0xf59e0b,
    rangeKm: 150,
    rangeLabel: 'до 150 км',
    altitudeKm: 50,
    altitudeLabel: '10–50 км',
    centerLatLon: [32.085, 34.781],
    interceptor: 'Противоракета Arrow 2',
    speed: '~9 Махов',
    speedKmS: 3.06,
    costPerShot: '~$2 000 000 – $3 000 000',
    targets: ['Баллистические ракеты в верхних слоях атмосферы'],
    manufacturer: 'IAI / Boeing (РЛС Super Green Pine)',
    status: 'В строю с 2000 года',
    description:
      'Комплекс ПРО верхних слоёв атмосферы. Двухступенчатая ракета: первая ступень отделяется на подъёме, вторая разгоняется до ~9 Махов, а после выгорания топлива летит по инерции и продолжает наводиться. Цель поражает осколочно-фугасная боевая часть с неконтактным взрывателем: прямое попадание не обязательно. В игре перехватывает баллистические ракеты на конечном участке, на дальности до 150 км и высоте от 10 до 50 км.'
  },
  {
    id: 'arrow-3',
    name: 'Хец-3',
    hebrew: 'חץ 3 (Arrow 3)',
    tier: 5,
    tierLabel: '5-й эшелон · Космос (вне атмосферы)',
    color: '#fb7185',
    colorHex: 0xfb7185,
    rangeKm: 2400,
    rangeLabel: 'до 2 400 км',
    altitudeKm: 400,
    altitudeLabel: '100–400 км',
    centerLatLon: [32.085, 34.781],
    interceptor: 'Заатмосферный кинетический перехватчик',
    speed: '~9 Махов',
    speedKmS: 3.06,
    costPerShot: '~$2 000 000 – $3 000 000',
    targets: ['Баллистические ракеты большой дальности', 'Заатмосферный перехват (космос)'],
    manufacturer: 'IAI / Boeing',
    status: 'В строю с 2017 года',
    description:
      'Верхний космический эшелон ПРО. В игре перехватывает на дальности до 2 400 км и высоте от 100 до 400 км (выше линии Кармана). Уничтожает баллистические ракеты большой дальности кинетическим ударом далеко за пределами страны.'
  }
];

// Ключевые города Израиля для маркеров на 3D-карте
window.ISRAEL_CITIES = [
  { name: 'Тель-Авив', lat: 32.085, lon: 34.781 },
  { name: 'Иерусалим', lat: 31.768, lon: 35.214 },
  { name: 'Хайфа', lat: 32.794, lon: 34.989 },
  { name: 'Беэр-Шева', lat: 31.253, lon: 34.791 },
  { name: 'Эйлат', lat: 29.558, lon: 34.948 }
];

// Сценарии угроз с реальными физическими скоростями (км/с), высотами и 3D-типами
window.THREAT_PRESETS = {
  drone: {
    label: 'БПЛА',
    modelType: 'uav',
    systemId: 'iron-dome',
    color: '#38bdf8',
    colorHex: 0xff5e57,
    peakHeightKm: 2.2,
    speedKmS: 0.052, // ~185 км/ч (реальная скорость ударного БПЛА)
    speedLabel: '185 км/ч',
    minRangeKm: 15,
    maxRangeKm: 2000,
    refRangeKm: 67,
    isCruise: true,
    originLatLon: [31.54, 34.49], // Северная Газа (~67 км от Тель-Авива, в зоне Железного купола)
    targetLatLon: [32.085, 34.781]
  },
  rocket: {
    label: 'РСЗО',
    modelType: 'rocket',
    systemId: 'iron-dome',
    color: '#38bdf8',
    colorHex: 0xff9f43,
    peakHeightKm: 24, // H/D ≈ 0,30 до 80 км: угол старта ~50° (с разбросом залпа ±14% — ~46–54°); 64 км → ~19 км, 70 км → ~21 км
    speedKmS: 0.54, // ~1.6–2 Маха (общий полёт 68 км ≈ 135 сек)
    speedLabel: '~1.8 Маха',
    minRangeKm: 4,
    maxRangeKm: 70, // Максимальная реальная дальность тяжёлых РСЗО (до 70 км)
    refRangeKm: 80, // только для высоты дуги: peakHeightKm × D / refRangeKm
    launchTriggerT: 0.71, // Железный купол перехватывает РСЗО вдвое дальше от Тель-Авива (~11–13 км) на высоте ~6–7 км!
    isCruise: false,
    originLatLon: [32.46, 35.30], // ~64 км от Тель-Авива (Самария, район Дженина)
    targetLatLon: [32.085, 34.781]
  },
  cruise: {
    label: 'Крылатая ракета',
    modelType: 'cruise',
    systemId: 'davids-sling',
    color: '#a78bfa',
    colorHex: 0xc084fc,
    peakHeightKm: 10, // Маршевая высота крылатой ракеты 10 км (уверенная зона перехвата «Пращи Давида»)
    speedKmS: 0.24, // ~860 км/ч (0.7 Маха)
    speedLabel: '860 км/ч',
    minRangeKm: 50,
    maxRangeKm: 2500,
    refRangeKm: 260,
    isCruise: true,
    originLatLon: [33.40, 37.10], // ~260 км от Тель-Авива
    targetLatLon: [32.085, 34.781]
  },
  ballisticMid: {
    label: 'Гадр (атм.)',
    modelType: 'ghadr',
    systemId: 'arrow-2',
    color: '#f59e0b',
    colorHex: 0xfbbf24,
    peakHeightKm: 95,
    speedKmS: 2.2, // ~6.5 Махов
    speedLabel: '~6.5 Махов',
    minRangeKm: 300,
    maxRangeKm: 1600,
    refRangeKm: 640,
    isCruise: false,
    originLatLon: [33.30, 41.50], // ~640 км (Западный Ирак)
    targetLatLon: [32.085, 34.781]
  },
  ballisticSpace: {
    label: 'Шахаб-3 (космос)',
    modelType: 'ballistic',
    systemId: 'arrow-3',
    color: '#fb7185',
    colorHex: 0xf43f5e,
    peakHeightKm: 360,
    speedKmS: 3.74, // Ровно 11.0 Махов (3.74 / 0.34)
    speedLabel: 'до 11 Махов',
    minRangeKm: 500,
    maxRangeKm: 2000,
    refRangeKm: 1500,
    boostSec: 105, // ~100–110 с до выгорания топлива (ЖРД)
    isCruise: false,
    originLatLon: [34.50, 50.50], // ~1 500 км (Иран)
    targetLatLon: [32.085, 34.781]
  }
};
