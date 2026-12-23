# Arquitectura y límites de responsabilidad

Este documento describe **lo que hay en este repositorio**. La SPA de catálogo
con reproductor de iframes que aparece en textos antiguos **no está aquí**: el
frontend se reduce a tres páginas estáticas (buscador de torrents + contador,
configurador y apoyo) y todo lo demás es backend del addon.

## Frontend sin build

| Archivo | Responsabilidad |
| --- | --- |
| `public/index.html` + `css/torrent-search.css` + `js/torrent-search.js` | Portada `/`: buscador de torrents solo por **Nombre**, **ID TMDb** e **ID IMDb** (Película/Serie y S/E en series). Autocompletado vía `GET /api/torrent-search/titles`, elección de ficha ante homónimos, cruce de IDs vía `GET /api/torrent-search`, etiquetas técnicas verificadas (`specs`), filtros locales por texto/calidad/idioma/tamaño sin repetir consultas, navegación rápida de episodios y copia de magnet/hash con fallback |
| `js/server-status.js` | Bloque inferior de `/`: contador de horas en línea (lee `/api/status` una vez, cuenta en el cliente y pausa el reloj con pestaña oculta), acompañado por la tarjeta de apoyo opcional en Ko-fi y el acceso a la opción cripto |
| `public/donation.html` + `js/donation.js` | Página `/donation`: Ko-fi, dirección de USDT BEP-20 en Binance Smart Chain (BSC) con botón de copiar, comunidad en Discord y nota de transparencia |
| `public/addon.html` + `js/config-*.js` | Configurador `/configure`: plataforma de destino, región, idiomas, calidad, orden, límite, estilo, debrid, importación de enlaces y restablecimiento. Genera el token base64url del enlace de instalación, incluido el JSON local opcional de puntuaciones |
| `js/config-poster-studio.js` + `css/config-poster-studio.css` | Estudio Información/Póster con ocho posiciones y opciones de badges, backdrops y preview Póster/Backdrop/Ficha. La simulación usa arte local y no hace red; sólo el botón expreso carga una imagen real. Esquema y estado del proveedor en [openposterdb.md](openposterdb.md) |
| `js/config-theme.js` | Temas visuales del configurador; **nunca** entra en el token |
| `js/config-i18n.js` | Textos en español, inglés, portugués y francés |
| `js/config-platform.js` | Instrucciones de instalación por app (Stremio, AIOStreams, Nuvio, SkyStream, WuPlay) y vista previa de la ficha del addon |
| `js/config-navigation.js` | Navegación por secciones; los anclajes funcionan sin JavaScript |
| `js/background-music.js` | Música de fondo con pausa/silencio recordados en `localStorage` |

Reglas que se mantienen:

- Sin build ni dependencias de navegador: HTML, CSS y JS servidos tal cual.
- El configurador **no muestra ni permite elegir proveedores de torrents**; sí
  los servicios debrid, porque la credencial la aporta el usuario.
- `localStorage` sólo guarda preferencias de tema, música y plataforma; el token
  de configuración vive en la URL.
- El buscador de `/` no pide cuenta ni clave debrid, no envía tokens de Stremio
  y renderiza títulos/etiquetas con `textContent`; si el usuario edita el
  nombre, descarta los IDs que hubiera autorrellenado una sugerencia anterior.

## Backend del addon

`addon/index.js` es la fachada pública que usan el router HTTP, los scripts y
las pruebas; los parsers exportados siguen disponibles desde esa ruta.

| Módulo | Responsabilidad |
| --- | --- |
| `http.js` | Rutas y validación: manifiesto, `stream`, `catalog`, proxy Cinemeta, `/api/torrent-search[/titles]`, `/api/platforms`, `/api/bot/*`, `/api/metrics`, `/api/status`, `/health`; compresión `gzip` negociada y cabeceras de caché/CORS. Ajusta el manifiesto dinámico al límite de 8192 bytes de Stremio |
| `web-torrents.js` | Búsqueda web de la portada: parseo de Nombre (con año opcional), IMDb (`tt…` o URL) y TMDb (numérico, `movie:`/`tv:` o URL); resolución por búsqueda/meta de Cinemeta y `requestTmdb` cuando el servidor tiene credencial; desambiguación de homónimos (`choose`) y cruce de IDs (`409`); ejecuta `getStreams` solo sobre proveedores torrent del servidor (sin fuentes abiertas, debrid ni HLS FanPelis) |
| `config.js` | Manifiesto, valores predeterminados y validación allowlistada del token (`debrid`, `linkMode`, `displayMode: info|poster|both` y `posterOptions`); registra Torznab, Prowlarr y Jackett como fuentes de servidor opcionales |
| `catalog.js` / `nuvio-catalogs.js` | Listas base de Cinemeta con caché y fallback en paralelo si el host se demora; precarga de primeras páginas al iniciar producción. Nuvio renueva su manifiesto en segundo plano y el endpoint espera como máximo 1,5 s antes de servir las listas base; su espera y la de TMDb se ejecutan en paralelo |
| `catalog-options.js` | Validación y aplicación de catálogos (`imdb`, `nuvio`, `tmdb`), plataformas y proveedores de póster RPDB/BetterPosters/OpenPosterDB. Comparte URLs entre catálogo y ficha, conserva original en `info`, IDs incompatibles y `ratings.offline`; OpenPosterDB usa sólo su clave pública documentada |
| `manifest.js` | Mide el manifiesto en bytes y lo compacta para el límite de 8192 bytes de Stremio; conserva filtros obligatorios, evita mutar cachés de proveedores y marca cuándo la respuesta debe ser `no-store` |
| `cinemeta-meta.js` | Descarga, caché y coalescing compartidos de fichas Cinemeta para streams, ratings y buscador web; evita consultar dos veces la misma obra |
| `series-title.js` | Distingue la serie pedida de otras que solo contienen su título («Dragon Ball Super» por «Dragon Ball») o que se llaman igual y son de otro año. `pareceOtraSerie` filtra en `selectStreams` lo que ningún proveedor verificó; `otraSerie`, más estricta, decide lo que se aporta a UMBRA |
| `release-sanity.js` | Quita de las películas lo que contiene el título y es otra cosa (libros, audiolibros, un «3of8» de otro documental), lo que pesa demasiado poco para su duración y las series de falsos: el mismo tamaño exacto en tres idiomas o más. También los packs de varias películas si no se sabe cuál es su archivo. No toca lo que un proveedor ya comprobó. |
| `otras-peliculas.js` | Quita las secuelas («The Matrix Reloaded» por «The Matrix») con los títulos de la búsqueda de Cinemeta. Solo pregunta si algún nombre es dudoso; si Cinemeta no responde, no filtra |
| `ratings.js` | Puntuaciones multiplataforma estilo WuPlay (IMDb, Rotten Tomatoes, Popcornmeter, Metacritic crítica/usuario, Letterboxd, Trakt, TMDb, FilmAffinity, Roger Ebert, MyAnimeList, MDBList), mapa de episodios/temporada, chips opcionales en recurso `meta` y búsqueda pública opcional. `ratings.publicAggregator` añade resolución opt-in mediante Rating Aggregator de ElfHosted más respaldo público, sin claves del usuario y con fallback ([ratings-aggregator.md](ratings-aggregator.md)). `ratings.offline` usa exclusivamente JSON incrustado o `RATINGS_LOCAL_FILE` y retorna antes de crear consultas externas; el modo en línea conserva Cinemeta, TMDb, MDBList, `RATINGS_INDEX_URL` y Wikidata. Formato local en [ratings-local.md](ratings-local.md) |
| `sources.js` | Registro de adaptadores, consultas concurrentes con plazos e Intelligent Debrid Search (IDS) en una sola pasada sobre candidatos filtrados; entrega `diagnostics.webItems` al colector opcional de `selectStreams` |
| `stream-results.js` | Fusión de metadatos por `infoHash` entre fuentes, descarte seguro de spam adulto, filtrado por idioma/calidad, orden con desempate de calidad/no-CAM, `behaviorHints` (`bingeGroup`, `videoSize`) y límite; colector opcional (`collect`) con detalle web (`specs`, magnet saneado con `PUBLIC_TRACKERS`, calidad, tamaños, `seeders` o `null`, idiomas y `Sub …`) |
| `platforms.js` | Catálogos por plataforma/región y transporte TMDb del servidor (`hasTmdbCredentials` / `requestTmdb`: Bearer `TMDB_READ_ACCESS_TOKEN`/`TMDB_ACCESS_TOKEN` o `TMDB_API_KEY`, nunca devueltos al cliente). Conserva `tmdbId` además del ID IMDb para construir backdrops sin confundir identificadores |
| `fanpelis.js` | Fuente HLS FanPelis: contrato verificado (`stream`, `movie`/`series`, prefijos `tt`/`tmdb:`), respuesta `{streams:[{name,title,url,behaviorHints}]}`; valida HLS HTTPS público y conserva solo los hints seguros (`bingeGroup`, `notWebReady`, `videoSize`, cabeceras permitidas) |
| `tungtube.js` | Fuente HLS opcional por variables (`TUNGTUBE_URL`, `TUNGTUBE_API_KEY`): `GET {base}/api/streams?type=&imdb=&season=&episode=`, Bearer si hay clave, sólo URLs HTTPS públicas `.m3u8`/`.mp4` y máximo 5 resultados; sin URL no hay petición ni se rastrea el sitio público |
| `common.js` | Normalización de títulos, magnets/trackers, `matches` y utilidades |
| `languages.js` | Detección de las etiquetas de audio con tablas compartidas de nombres/códigos, separación de subtítulos y caché acotada |
| `episodes.js` | Coincidencia de temporada/episodio y packs |
| `torrent-file.js` | Bencode acotado, infoHash SHA-1 y `fileIdx` dentro de packs |
| `archive.js` / `open-cinema.js` / `discovery-media.js` | MP4 de Internet Archive, Library of Congress y NASA/Europeana |
| `presentation.js` | Estilos de presentación de los streams (17 formatos) |
| `providers/` | Adaptadores agrupados: Nyaa, anime, Tsukihime, índices generales, RSS, búsqueda web y Torznab |
| `provider-gates.js` / `request-gate.js` | Caché, coalescing y esperas cancelables por proceso y por fuente |
| `request.js` / `errors.js` | Transporte compartido (concurrencia, límite de cuerpo) y plazos propagados |
| `destinations.js` / `compat.js` | URLs y DNS validados en el socket; `runtimeFetch` (undici) y polyfills de Node 18 |
| `rate-limit.js` / `audit.js` | Límite de entrada por categoría (memoria o Redis REST) y auditoría JSON sin IPs ni tokens |
| `debrid.js` | 12 servicios debrid de la cuenta del usuario: búsqueda IDS de caché, promoción `[XX+]` y enlaces directos ([debrid.md](debrid.md)) |
| `spinflix-bot.js` | Catálogo, búsqueda y ficha de la API del bot ([README](../README.md)) |
| `support-message.js` | Texto localizado del sello de comunidad en Discord (`https://discord.gg/t9CV2jXRVN`) al entregar streams |

`/configure` serializa `linkMode` en el token. `both` (predeterminado, también
para tokens anteriores que no tengan ese campo) combina torrents, HLS de
FanPelis y conserva los medios abiertos disponibles; `torrents` omite HLS y
vídeos directos; `hls` consulta únicamente FanPelis y no necesita metadatos de
Cinemeta. La selección no controla proveedores torrent individuales: todas las
fuentes de esa clase siguen activas automáticamente cuando el modo las incluye.
FanPelis continúa siendo la única excepción autorizada de addon externo.

`displayMode` separa la información de la imagen sin reinterpretar los tokens
antiguos: `info` conserva el arte original, `poster` suprime la salida JSON de
ratings y `both` combina ambas. La ausencia del campo mantiene el comportamiento
legacy. OpenPosterDB no sustituye el agregador JSON; su estado de disponibilidad
y las sondas HTTP 500 pendientes están documentados en
[openposterdb.md](openposterdb.md). El modo `ratings.offline` bloquea también
todos los proveedores externos de imágenes.

Las cachés y las pausas por fuente son **por proceso**: no son un límite global
ni una caché distribuida. El rate limiting de entrada puede ser distribuido con
Redis REST ([operations.md](operations.md)); si el almacén falla, degrada al
límite local y lo audita. Los adaptadores no importan `addon/index.js`, para
evitar dependencias circulares.

## Despliegue

`server.js` sirve `public/`, ejecuta `addon/http.js` y aplica cabeceras de
seguridad (CSP sin scripts inline, `X-Frame-Options` fuera del modo vista
previa, `Referrer-Policy: no-referrer`, `Permissions-Policy` restrictiva y
`Strict-Transport-Security` de un año solo con TLS ya terminado y
`NODE_ENV=production`). Las respuestas JSON declaran `Vary: Accept-Encoding`
porque conviven la variante comprimida y la clara bajo la misma URL. Beamup
construye con el buildpack de Node y pone un nginx con caché cuyo fallback de
la plantilla es de 2 h, sujeto a las cabeceras de cada respuesta:
[deploy.md](deploy.md) y, para el despliegue automático desde GitHub,
[beamup-actions.md](beamup-actions.md).

## Aportador externo (UMBRA)

`addon/umbra-api.js` y `scripts/umbra-aportar-api.js` implementan el camino
vigente: el asistente de `/aportar` no envía un formulario, habla con
`/api/aportes/…` en JSON. El módulo construye el cuerpo del aporte, pide la
inspección del magnet y crea y envía el borrador con la cookie del operador.
`addon/umbra-rutas.js` lee los bundles públicos del sitio para descubrir esas
rutas y `scripts/umbra-sonda.js` las publica en cada ejecución.

`addon/umbra-aportar.js` y `scripts/umbra-aportar.js` son una herramienta de
mantenimiento, no parte del addon: se ejecutan solo en GitHub Actions
(`.github/workflows/aportar-umbra.yml`) y publican un aporte en
`https://umbra-lat.org` con la cookie del operador (secreto `UMBRA_COOKIE`). El
módulo parsea el formulario real del sitio, mapea los campos por sinónimos,
arma el multipart y valida el `.torrent` con `parseTorrent`; el script
reutiliza `searchWebTorrents` para elegir el release. Ningún proceso del
servidor importa estos archivos, ninguna ruta HTTP los expone y la cookie no se
escribe en disco: [umbra-api.md](umbra-api.md) y
[umbra-aportar.md](umbra-aportar.md).

## Verificación

```sh
npm ci --ignore-scripts
npm test
node scripts/http-smoke.js
node scripts/beamup-check.js
node scripts/beamup-live-version.js https://<hash>-magnetar.baby-beamup.club
```

Las pruebas cubren parsers con fixtures, validación SSRF, rate limiting,
auditoría, debrid, la UI del configurador y del buscador de `/` con jsdom,
los contratos de `/api/torrent-search[/titles]` y las rutas HTTP reales.
Son pruebas controladas: validan nuestra lógica, no la disponibilidad de las
fuentes externas.

Mantener los cambios de estructura separados de los cambios de parsers. No
añadir fuentes nuevas para resolver un fallo de navegación o de interfaz.
