# Внешние ресурсы и лицензии

Все картографические тайлы загружаются напрямую с серверов поставщиков, в репозитории они не хранятся. Атрибуция выводится строкой внизу экрана (`#mapAttribution` в `index.html`), меняется вместе со стилем карты и остаётся видимой в режиме «Чистый экран».

| Ресурс | Где используется | Источник | Лицензия / условия | Атрибуция |
|---|---|---|---|---|
| ~~Google Satellite~~ (`mt{0-3}.google.com/vt/lyrs=s`) | Был в `MAP_STYLES.satellite.baseUrl` | Google | Прямой доступ к тайлам вне Google Maps API запрещён условиями Google | **Удалён**, заменён на EOxCloudless |
| EOxCloudless — Sentinel-2 cloudless 2024 (слой `s2cloudless-2024_3857`) | `MAP_STYLES.satellite.baseUrl`, режим «Спутник» | EOX IT Services GmbH, WMTS `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg` | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), только некоммерческое использование ([cloudless.eox.at/license-non-commercial](https://cloudless.eox.at/license-non-commercial)); коммерческое использование требует платной лицензии EOX | `EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2024)` |
| Esri World Dark Gray Reference (подписи) | `MAP_STYLES.*.labelsUrl`, оба режима | Esri, `server.arcgisonline.com` / `services.arcgisonline.com` | [Условия Esri](https://developers.arcgis.com/documentation/esri-and-data-attribution/) | `Powered by Esri` + `Sources: Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS user community` (поле `copyrightText` сервиса) |
| Esri World Dark Gray Base | `MAP_STYLES.tactical.baseUrl`, режим «Тактическая» | Esri, `server.arcgisonline.com` / `services.arcgisonline.com` | [Условия Esri](https://developers.arcgis.com/documentation/esri-and-data-attribution/) | `Powered by Esri` + `Sources: Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS user community` |
| Three.js r128 | Весь 3D-рендер | CDN jsDelivr | MIT | — |

Тайлы EOX запрашиваются только до Z14 (`maxZoom` в `MAP_STYLES.satellite`): родное разрешение Sentinel-2 10 м/пикс., выше сервер лишь растягивает снимок. Год 2024 выбран, потому что в мозаике 2025 у Беэр-Шевы летний снимок стыкуется с зимним.

При смене года слоя EOX обновите год и в URL слоя, и в тексте атрибуции. Список источников Esri сверяйте с `copyrightText` сервисов (Esri просит проверять его периодически).
