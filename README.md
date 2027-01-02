# ПВО / ПРО Израиля — 3D-симулятор

Интерактивная 3D-визуализация эшелонированной ПРО Израиля (Железный купол, Праща Давида, Хец-2, Хец-3) на реальной карте.

**Live:** https://israel-air-defense-3d-sim.netlify.app

## Стек
Чистый JavaScript + [Three.js r128](https://threejs.org/) (лежит в `vendor/`), без сборки.

| Файл | Назначение |
|---|---|
| `index.html` | Разметка HUD, панели, модальные окна |
| `styles.css` | Стили интерфейса |
| `data.js` | Проекция карты, ТТХ систем ПВО, угрозы, города |
| `engine3d.js` | 3D-движок (класс `DefenseEngine3D`) |
| `app.js` | Логика UI, сценарии, статистика |
| `power4.js`, `staging3d.js`, `solid-plume.js` | Сцена Power 4, ступени, дымные следы |
| `warhead-fire.js`, `stage-plasma.js`, `entry-glow.js` | Вход в атмосферу: огонь вблизи и свет издалека ночью |
| `intercept-debris.js` | Раскалённые и горящие обломки после перехвата ночью |
| `sky-flash.js` | Вспышка ночью: зарево в дымке и на земле, догорание огня в дыме, взорвался ли заряд цели, белая вспышка «Хец-3» в космосе |
| `intercept-audio.js`, `plume-audio.js`, `reentry-sound.js` | Звук |
| `i18n.js` | Перевод RU / EN |
| `mobile.js`, `mobile.css` | Интерфейс для телефона |
| `data/borders.geojson` | Границы стран (Natural Earth) |
| `tiles/` | Заранее скачанные тайлы EOX (Z4–Z12) |
| `tools/bake_eox_tiles.py` | Скрипт, который их скачивает |

## Карты и атрибуция
- **Спутник:** EOxCloudless (Sentinel-2 cloudless 2024) от EOX IT Services GmbH, лицензия CC BY-NC-SA 4.0, только некоммерческое использование.
- **Тактическая карта и подписи:** Esri World Dark Gray (Powered by Esri; Sources: Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS user community).

Тайлы спутника Z4–Z12 по Израилю и региону хранятся в `tiles/` и грузятся с самого сайта; обновить их можно скриптом `python3 tools/bake_eox_tiles.py`.

Строка атрибуции всегда показана внизу экрана, в том числе в режиме «Чистый экран». Подробности и точные тексты в [`ASSETS.md`](ASSETS.md).

## Локальный запуск
```bash
python3 -m http.server 8000
```
Затем открыть http://localhost:8000

## Деплой
Статический сайт: Netlify публикует корень репозитория (`netlify.toml`).
