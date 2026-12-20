# Внешние ресурсы и лицензии

Все картографические тайлы загружаются напрямую с серверов поставщиков, в репозитории они не хранятся. Атрибуция выводится строкой внизу экрана (`#mapAttribution` в `index.html`), меняется вместе со стилем карты и остаётся видимой в режиме «Чистый экран».

| Ресурс | Где используется | Источник | Лицензия / условия | Атрибуция |
|---|---|---|---|---|
| ~~Google Satellite~~ (`mt{0-3}.google.com/vt/lyrs=s`) | Был в `MAP_STYLES.satellite.baseUrl` | Google | Прямой доступ к тайлам вне Google Maps API запрещён условиями Google | **Удалён**, заменён на EOxCloudless |
| EOxCloudless — Sentinel-2 cloudless 2024 (слой `s2cloudless-2024_3857`) | `MAP_STYLES.satellite.baseUrl`, режим «Спутник» | EOX IT Services GmbH, WMTS `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg` | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), только некоммерческое использование ([cloudless.eox.at/license-non-commercial](https://cloudless.eox.at/license-non-commercial)); коммерческое использование требует платной лицензии EOX | `EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2024)` |
| Esri World Dark Gray Reference (подписи) | `MAP_STYLES.*.labelsUrl`, оба режима | Esri, `server.arcgisonline.com` / `services.arcgisonline.com` | [Условия Esri](https://developers.arcgis.com/documentation/esri-and-data-attribution/) | `Powered by Esri` + `Sources: Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS user community` (поле `copyrightText` сервиса) |
| Esri World Dark Gray Base | `MAP_STYLES.tactical.baseUrl`, режим «Тактическая» | Esri, `server.arcgisonline.com` / `services.arcgisonline.com` | [Условия Esri](https://developers.arcgis.com/documentation/esri-and-data-attribution/) | `Powered by Esri` + `Sources: Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS user community` |
| Three.js r128 | Весь 3D-рендер | CDN jsDelivr | MIT | — |

Тайлы EOX Z4–Z12 по Израилю и региону (4608 файлов, ~71 МБ) лежат в репозитории в `tiles/eox-s2cloudless-2024/{z}/{y}/{x}.jpg` и раздаются самим сайтом: карта появляется сразу и не зависит от лимитов сервера EOX (он отвечает 403 при частых перезагрузках). Они скачаны скриптом `tools/bake_eox_tiles.py`; диапазоны совпадают с `LOCAL_TILE_RANGES` в `engine3d.js`. Лицензия CC BY-NC-SA 4.0 разрешает такое распространение при сохранении атрибуции и некоммерческом использовании. Остальные тайлы (Z13–Z14 вблизи и дальние края) запрашиваются у EOX напрямую.

На Z11+ у EOX море почти чёрное, а на Z10 и ниже синее, поэтому шейдер выбрасывает тёмно-синие пиксели моря на Z11+ и показывает под ними воду нижних зумов.

Тайлы EOX запрашиваются только до Z14 (`maxZoom` в `MAP_STYLES.satellite`): родное разрешение Sentinel-2 10 м/пикс., выше сервер лишь растягивает снимок. Год 2024 выбран, потому что в мозаике 2025 у Беэр-Шевы летний снимок стыкуется с зимним.

При смене года слоя EOX обновите год и в URL слоя, и в тексте атрибуции. Список источников Esri сверяйте с `copyrightText` сервисов (Esri просит проверять его периодически).
