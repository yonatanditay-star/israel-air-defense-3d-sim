# Внешние ресурсы и лицензии

Спутниковые тайлы EOX Z4–Z12 лежат в репозитории (`tiles/`), остальные тайлы загружаются напрямую с серверов поставщиков. Атрибуция выводится строкой внизу экрана (`#mapAttribution` в `index.html`), меняется вместе со стилем карты и остаётся видимой в режиме «Чистый экран».

| Ресурс | Где используется | Источник | Лицензия / условия | Атрибуция |
|---|---|---|---|---|
| ~~Google Satellite~~ (`mt{0-3}.google.com/vt/lyrs=s`) | Был в `MAP_STYLES.satellite.baseUrl` | Google | Прямой доступ к тайлам вне Google Maps API запрещён условиями Google | **Удалён**, заменён на EOxCloudless |
| EOxCloudless — Sentinel-2 cloudless 2024 (слой `s2cloudless-2024_3857`) | `MAP_STYLES.satellite.baseUrl`, режим «Спутник» | EOX IT Services GmbH, WMTS `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg` | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), только некоммерческое использование ([cloudless.eox.at/license-non-commercial](https://cloudless.eox.at/license-non-commercial)); коммерческое использование требует платной лицензии EOX | `EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2024)` |
| Esri World Dark Gray Reference (подписи) | `MAP_STYLES.*.labelsUrl`, оба режима | Esri, `server.arcgisonline.com` / `services.arcgisonline.com` | [Условия Esri](https://developers.arcgis.com/documentation/esri-and-data-attribution/) | `Powered by Esri` + `Sources: Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS user community` (поле `copyrightText` сервиса) |
| Esri World Dark Gray Base | `MAP_STYLES.tactical.baseUrl`, режим «Тактическая» | Esri, `server.arcgisonline.com` / `services.arcgisonline.com` | [Условия Esri](https://developers.arcgis.com/documentation/esri-and-data-attribution/) | `Powered by Esri` + `Sources: Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS user community` |
| Огни городов ночью | `tiles/night-lights-wide.png`, `tiles/night-lights-levant.png` (`tools/bake_night_lights.py`, режимы «Закат» и «Ночь») | NASA Black Marble 2016 (Suomi NPP VIIRS), NASA Goddard Space Flight Center, плитки NASA GIBS / ESDIS, слой `VIIRS_Black_Marble` | Данные NASA, просят указывать источник | В «Справке» игры |
| Берег для ночных фонарей | `tiles/night-coast.png` (`tools/bake_night_coast.py`) | Посчитан из тайлов EOxCloudless 2024, которые уже лежат в репозитории | CC BY-NC-SA 4.0, как у исходного снимка | Та же, что у карты |
| Солнце, луна, звёзды | `daytime.js` | Положение солнца и луны считается по формулам NOAA, рисунок звёзд условный | Сторонних лицензий нет | — |
| Three.js r128 | Весь 3D-рендер | `vendor/three-0.128.0.min.js` (npm `three@0.128.0`) | MIT, текст в `vendor/three-LICENSE.txt` | В заголовке файла и в `vendor/three-LICENSE.txt` |
| Границы стран | `data/borders.geojson`, вырезка: долгота −20…85, широта 0…62; вдали от Ближнего Востока линии упрощены примерно до 0,7 км | [Natural Earth](https://www.naturalearthdata.com/) 1:10m admin_0 boundary lines | Общественное достояние | Не требуется |
| Записи перехвата, 6 файлов | `audio/*.wav`, `intercept-audio.js` | **Источник не задокументирован** | **Не подтверждена** | **Уточнить до широкой публикации** |
| Звук удара РСЗО о землю | `audio/grad_impact_4a.wav`, `4c.wav` (`4b.wav` лежит в папке, в игре не используется) | KVV_Audio, «EXPLReal_Artillery Shell Explosions Distant 01», https://freesound.org/people/KVV_Audio/sounds/800710/ (обрезано, отфильтровано) | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/), только некоммерческое использование | В «Справке» игры |
| Звук удара РСЗО о землю | `audio/grad_impact_6.wav` | CGEffex, «Impact Explosion», https://freesound.org/people/CGEffex/sounds/100773/ (обрезано) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | В «Справке» игры |
| Звук удара БПЛА о землю | `audio/uav_impact_close_2.wav` (лежит в папке, в игре не используется) | shaynecantly, «Miners Explosion», https://freesound.org/people/shaynecantly/sounds/131555/ (обрезано, отфильтровано) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Только здесь |
| Звук удара БПЛА о землю | `audio/uav_impact_close_1.wav`, `far_1.wav` | SoundFX.studio, «Distance Explosion Sound», https://freesound.org/people/SoundFX.studio/sounds/456272/ (обрезано, отфильтровано) | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/), только некоммерческое использование | В «Справке» игры |
| Звук удара БПЛА о землю | `audio/uav_impact_far_2.wav` (лежит в папке, в игре не используется) | Benboncan, «Blast», https://freesound.org/people/Benboncan/sounds/73005/ (обрезано, отфильтровано) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Только здесь |
| Музыка трейлера, пуски и двигатели | `engine3d.js`, `plume-audio.js` | Синтезированы в браузере кодом проекта, записей нет | Сторонних лицензий нет | — |
| 3D-модели, облака, эффекты | `engine3d.js`, `shahab3-model.js`, `flyer-models.js` и модули эффектов | Построены кодом проекта, готовых моделей и картинок нет | Сторонних лицензий нет | — |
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

Звуки взрывов крылатой ракеты и РСЗО собраны из записей, перечисленных выше (обрезаны, смешаны, замедлены или ускорены):
- `audio/grad_blast.wav`: CGEffex (CC BY 4.0), KVV_Audio (CC BY-NC 4.0), SoundFX.studio (CC BY-NC 4.0).
- `audio/cruise_impact_close.wav`, `cruise_impact_far.wav`: SoundFX.studio «Distance Explosion Sound» (CC BY-NC 4.0).
- `audio/ballistic_impact_close.wav`, `ballistic_impact_far.wav`: удар «Гадра» и «Шахаб-3», смесь записей `uav_impact_*` и `grad_impact_6` / `grad_blast` (источники и лицензии те же, включая CC BY-NC 4.0), плюс синтезированный низкий толчок.
