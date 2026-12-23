# Внешние ресурсы и лицензии

Спутниковые тайлы EOX Z4–Z12 лежат в репозитории (`tiles/`), остальные тайлы загружаются напрямую с серверов поставщиков. Атрибуция выводится строкой внизу экрана (`#mapAttribution` в `index.html`), меняется вместе со стилем карты и остаётся видимой в режиме «Чистый экран».

| Ресурс | Где используется | Источник | Лицензия / условия | Атрибуция |
|---|---|---|---|---|
| ~~Google Satellite~~ (`mt{0-3}.google.com/vt/lyrs=s`) | Был в `MAP_STYLES.satellite.baseUrl` | Google | Прямой доступ к тайлам вне Google Maps API запрещён условиями Google | **Удалён**, заменён на EOxCloudless |
| EOxCloudless — Sentinel-2 cloudless 2024 (слой `s2cloudless-2024_3857`) | `MAP_STYLES.satellite.baseUrl`, режим «Спутник» | EOX IT Services GmbH, WMTS `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg` | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), только некоммерческое использование ([cloudless.eox.at/license-non-commercial](https://cloudless.eox.at/license-non-commercial)); коммерческое использование требует платной лицензии EOX | `EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2024)` |
| Esri World Dark Gray Reference (подписи) | `MAP_STYLES.*.labelsUrl`, оба режима | Esri, `server.arcgisonline.com` / `services.arcgisonline.com` | [Условия Esri](https://developers.arcgis.com/documentation/esri-and-data-attribution/) | `Powered by Esri` + `Sources: Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS user community` (поле `copyrightText` сервиса) |
| Esri World Dark Gray Base | `MAP_STYLES.tactical.baseUrl`, режим «Тактическая» | Esri, `server.arcgisonline.com` / `services.arcgisonline.com` | [Условия Esri](https://developers.arcgis.com/documentation/esri-and-data-attribution/) | `Powered by Esri` + `Sources: Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS user community` |
| Three.js r128 | Весь 3D-рендер | `vendor/three-0.128.0.min.js` (npm `three@0.128.0`) | MIT, текст в `vendor/three-LICENSE.txt` | В заголовке файла и в `vendor/three-LICENSE.txt` |
| Границы стран | `data/borders.geojson`, вырезка по региону | [Natural Earth](https://www.naturalearthdata.com/) 1:10m admin_0 boundary lines | Общественное достояние | Не требуется |
| Записи перехвата, 6 файлов | `audio/*.wav`, `intercept-audio.js` | **Источник не задокументирован** | **Не подтверждена** | **Уточнить до широкой публикации** |
| Музыка трейлера, пуски и двигатели | `engine3d.js`, `plume-audio.js` | Синтезированы в браузере кодом проекта, записей нет | Сторонних лицензий нет | — |
| 3D-модели, облака, эффекты | `engine3d.js` и модули эффектов | Построены кодом проекта, готовых моделей и картинок нет | Сторонних лицензий нет | — |
| Звук входа боеголовки в атмосферу | `reentry-sound.js` | Синтезирован в браузере (Web Audio) кодом проекта, записей нет | Сторонних лицензий нет | — |

Тайлы EOX Z4–Z12 по Израилю и региону (4608 файлов, ~71 МБ) лежат в репозитории в `tiles/eox-s2cloudless-2024/{z}/{y}/{x}.jpg` и раздаются самим сайтом: карта появляется сразу и не зависит от лимитов сервера EOX (он отвечает 403 при частых перезагрузках). Они скачаны скриптом `tools/bake_eox_tiles.py`; диапазоны совпадают с `LOCAL_TILE_RANGES` в `engine3d.js`. Лицензия CC BY-NC-SA 4.0 разрешает такое распространение при сохранении атрибуции и некоммерческом использовании. Остальные тайлы (Z13–Z14 вблизи и дальние края) запрашиваются у EOX напрямую.

Вода у EOX разного цвета: на Z11+ почти чёрная, на Z10 и ниже синяя с рельефом дна, светлее на шельфе у берегов. Поэтому шейдер приводит воду к одному цвету: на Z≤10 тёмная и синяя вода плавно перекрашивается в единый синий, на Z11+ тёмная вода плавно становится прозрачной, и под ней видна эта вода. Тайлы Z11+ целиком из открытого моря не показываются. Швы между сценами на суше (например, в пустыне Сирии и Иордании) есть в самой мозаике EOX, и шейдер их не убирает.

Тайлы EOX запрашиваются только до Z14 (`maxZoom` в `MAP_STYLES.satellite`): родное разрешение Sentinel-2 10 м/пикс., выше сервер лишь растягивает снимок. Год 2024 выбран, потому что в мозаике 2025 у Беэр-Шевы летний снимок стыкуется с зимним.

При смене года слоя EOX обновите год и в URL слоя, и в тексте атрибуции. Список источников Esri сверяйте с `copyrightText` сервисов (Esri просит проверять его периодически).

**Выравнивание швов мозаики.** В EOxCloudless соседние снимки разных дат стыкуются прямыми линиями с разницей тона (пустыни Сирии, Ирака, Иордании, север Саудовской Аравии). `tools/seam_correction.py` находит эти швы на мозаике Z7 и строит плавное поле поправки цвета (`tiles/eox-seam-correction.png`, ≈0,6 МБ). Шейдер карты применяет его ко всем зумам, поэтому цвет не меняется при смене уровня детализации. Сами снимки не изменены. Края красных песков (Нефуд, Дехна) не трогаются, потому что это естественная граница. Тонкие остаточные линии на месте швов могут быть видны вблизи, так как поле рассчитано с шагом около 1,2 км. Сезонный шов по границе Голаны/Иордания — Сирия гасит отдельное поле `tiles/eox-border-correction.png` (`tools/border_correction.py`; линии границ — Natural Earth, общественное достояние).

**Шрифты интерфейса** (`fonts/`): Inter (The Inter Project Authors) и JetBrains Mono (The JetBrains Mono Project Authors), лицензия SIL Open Font License 1.1. Тексты лицензий лежат рядом, их нужно хранить вместе со шрифтами.

## Что ограничивает публикацию

- **Некоммерческое использование.** Из-за тайлов EOX (CC BY-NC-SA 4.0) сайт можно свободно показывать бесплатно и без рекламы. Для продажи, рекламы или платного доступа нужна коммерческая лицензия EOX либо другая карта (мозаика EOX за 2016 год доступна под CC BY 4.0).
- **Esri.** Тактическая карта и подписи запрашиваются у открытых адресов Esri без учётной записи. Условия Esri предполагают подписку или ключ ArcGIS. До широкой публикации нужен ключ ArcGIS Location Platform или замена этого слоя.
- **Записи `audio/*.wav`.** Нужно подтвердить, откуда они взяты. Если источник неизвестен, их можно удалить: игра сама перейдёт на синтезированный хлопок.
