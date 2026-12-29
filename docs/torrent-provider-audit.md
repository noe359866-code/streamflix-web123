# Auditoría interna de proveedores

> Documento histórico/técnico del motor interno. La web pública sólo exponen búsqueda con filtro ES strict; no publica catálogos, streams, manifiesto ni configurador.

# Auditoría del solicitador de torrents

**Fecha de la revisión original:** 8 de diciembre de 2026; **revisado el 13 de diciembre de 2026 (0.0.2)** sobre el árbol de esa fecha: **66 adaptadores torrent directos predeterminados** y Torznab opcional, más cuatro fuentes abiertas que no son indexadores torrent (Archive, LOC, NASA y Europeana), **70 fuentes directas en total**. En la auditoría anti-protecciones del 13 de diciembre se retiraron del conjunto activo las 7 webs con protecciones pesadas, PoW, CAPTCHA o TLS roto desde servidor (`1337x`, `btdig`, `bt52`, `dontorrent`, `tamilmv`, `rutrackerru` y `torrentby`, manteniendo sus IDs en `KNOWN_PROVIDERS` para compatibilidad con tokens antiguos) y se añadieron 9 fuentes públicas directas limpias sin desafíos (`seadex`, `zamundalife`, `filemood`, `sktorrent`, `btdirectory`, `bigfangroup`, `comando`, `bt1lou` y `nnmclub`).

> Nota de vigencia (revisión en vivo de los doce addons de Stremio, 29 de diciembre de 2026): con el título canario `tt1160419`, **responden con torrents** Torrentio (v0.0.15), Peerflix (2.33.0, español), TorrentsDB, FreeClaw (1.1.0), Magnetio, TorrentClaw, Spanish Streams y StremThru Torz; los manifiestos de Comet (2.0.0) y MediaFusion (6.3.0) responden `configurationRequired: false`. **Dos han perdido su perfil público**: LatinoBox devuelve «Cuenta Suspendida» (su token `P2P_…` fue bloqueado por el administrador) y Meteor «not configured / configuration could not be read». Ambos se detectan ahora como `UPSTREAM_UNCONFIGURED` (aviso sin info-hash, no búsqueda vacía) y su puerta los enfría tras dos fallos en vez de gastar una petición por título; se recuperan solos cuando su dueño regenere el perfil, o se les pone uno propio con `LATINOBOX_BASE_URL` / `METEOR_BASE_URL`. La comprobación es repetible con `node scripts/umbra-doctor.js --profundo`.
>
> Nota de vigencia (actualización del 28 de diciembre de 2026): el registro actual describe las **90 fuentes directas (86 adaptadores torrent + Archive/LOC/NASA/Europeana)**; con TPB API opcional mediante `TPB_API_URL`, CPASBIEN opcional mediante `CPASBIEN_BASE_URL`, Torrent Indexer/BluDV opcional mediante `TORRENT_INDEXER_URL` y TPB.run predeterminado con `TPBRUN_BASE_URL` como override opcional. El 25-dic-2026 el propietario autorizó cinco addons de Stremio como fuentes por defecto para `/stream/{movie|series}/{imdb}.json` (Torrentio, Peerflix, TorrentsDB, FreeClaw, Magnetio), el 26-dic-2026 añadió Comet, MediaFusion y LatinoBox, ese mismo día TorrentClaw tras pedir «buscar más», después Meteor, Spanish Streams y StremThru Torz; en total doce, y el resto de addons anidados siguen excluidos. Los omite `<FUENTE>_BASE_URL=off`. FanPelis sigue como **fuente HLS externa separada** (no forma parte del registro ni del análisis de adaptadores torrent). Verificados en vivo el 26-dic-2026 (manifiesto + `/stream` por IMDb): FreeClaw, Torrentio, TorrentsDB, TorrentClaw (película y serie), Meteor (película y serie, con su perfil opaco `/v2/…`), Spanish Streams (película y serie) y LatinoBox con su perfil P2P `/c/…` (su raíz exige configuración y sin ella solo devuelve un aviso sin `infoHash`); los manifiestos de Comet y MediaFusion responden `configurationRequired: false`. **StremThru Torz no se ha podido comprobar en vivo desde este entorno**: su perfil P2P se decodificó localmente y su formato se contrastó con el código público de StremThru; las pruebas automatizadas usan respuestas simuladas. El rate limiting de entrada distribuido opcional (Redis REST) y los servicios debrid de la cuenta del usuario tienen su propio documento ([operations.md](operations.md), [debrid.md](debrid.md)). Las cifras históricas de pruebas se conservan en cada sección; la verificación actual está en [reliability.md](reliability.md).

## Ampliación de la revisión: todas las fuentes (13 de diciembre de 2026)

- Matriz sin red: las **70 fuentes directas predeterminadas**, en películas y series,
  ante HTTP 503, JSON de esquema inesperado y fallos de conexión (408 casos). FanPelis HLS se prueba en una suite separada con respuestas simuladas; su contrato `stream`/`movie`/`series`/`tt`/`tmdb:` se contrastó en vivo el 16 de diciembre de 2026 (ver [provider-history.md](provider-history.md)).
  Los casos no aplicables comprueban que no se consulta la fuente. Europeana
  sin clave comprueba la ausencia de peticiones; se prueba además por separado
  con una clave simulada, igual que Torznab con configuración simulada.
- Fallos reproducidos y corregidos: NASA ocultaba fallos HTTP; NASA, LOC y
  Archive convertían esquemas JSON inesperados en búsquedas vacías. Archive y
  NASA también ocultaban que habían fallado todas las fichas de un resultado.
- Las fichas válidas se conservan aunque otras fallen. Si no queda ningún
  resultado y hubo un fallo, se propaga el diagnóstico; no se cachea como vacío
  válido. Europeana valida su esquema y su indicador explícito de error.
- El script `scripts/providers-live-audit.js` incluye ahora Archive, LOC, NASA
  y Europeana, además de Torznab cuando esté configurado. Cuenta por separado
  hashes y enlaces directos; Europeana sin clave se informa como «sin configurar».
- Las ejecuciones Node/shell de este entorno tienen salida restringida a GitHub y registros de paquetes. La consulta puntual del manifiesto y de cuatro rutas de FanPelis quedó documentada por separado; no equivale a una prueba sostenida. La única sonda en vivo de los otros candidatos nuevos fue una consulta fija en GitHub Actions: 1337x devolvió 403 de Cloudflare y BTDig una página de posible desafío sin hashes (ver [provider-history.md](provider-history.md)). No se certifican disponibilidad sostenida, seeders, reproducción ni autenticación real de servicios debrid; la suite de debrid usa servicios simulados.

### Repetir la comprobación real fuera de este entorno

En Actions, ejecutar manualmente **Auditoría real de fuentes torrent**
(`.github/workflows/providers-live-audit.yml`) sobre el commit actualizado.
El workflow consulta cuatro grupos y publica los diagnósticos en los logs.
No descarga vídeo ni contacta peers BitTorrent.
Europeana y Torznab sólo se ejercitan en vivo si el entorno del proceso tiene
sus variables de servidor configuradas; el workflow no copia automáticamente
las variables que estén guardadas en Beamup.

En una máquina con acceso a los proveedores:

```sh
npm ci --omit=dev --ignore-scripts
LIVE_PROVIDER_AUDIT=1 AUDIT_GROUP=0 node scripts/providers-live-audit.js
# Repetir con AUDIT_GROUP=1, 2 y 3 para cubrir todos los grupos.
```

Un resultado vacío para las muestras no demuestra que el proveedor esté caído.

## Veredicto

La separación entre búsqueda, parseo y selección es una base aprovechable, pero **no estaba completamente bien construido el manejo de peticiones y resultados**. Había fallos reproducibles en diagnósticos, cancelación, enlaces y selección de episodios. Se corrigieron los casos descritos abajo y se añadieron regresiones.

**Esto es una revisión de código con respuestas controladas, no una certificación de las webs actuales.** No se consultaron sistemáticamente las 54 fuentes en vivo ni se descargó vídeo o se contactó con peers BitTorrent. Las sondas puntuales (1337x, BTDig, DMHY, Torrentsome, 52BT, Trove, Kickass, BTSOW, Torrent Kitty y Mikan) se documentan en [provider-history.md](provider-history.md); las pruebas de rutas comprueban qué petición construye cada adaptador, no que una web siga aceptando ese contrato hoy.

## Hallazgos corregidos

| Hallazgo reproducido | Cambio |
| --- | --- |
| 11 adaptadores ocultaban un HTTP 503 como `[]` exitoso: YTS, TheRARBG, RuTor, Nyaa y las siete fuentes españolas | Los mirrors agotados y los cooldowns conservan el error. Las fuentes españolas tienen resultado, diagnóstico y gate independientes. |
| Fuentes no aplicables —por ejemplo EZTV al pedir una película— contaban como respuestas satisfactorias | Se omiten antes de consultar y se registran en `diagnostics.skipped`; no ocultan la caída de las fuentes aplicables. |
| Un plazo vencido solo dejaba de esperar, pero no detenía necesariamente consultas anidadas o en cola | El contexto de la consulta transmite un `AbortSignal` a transporte, lectura y gates; no se inicia otro mirror tras vencer. |
| Colas sin límite y algunas APIs sin gate | Scheduler compartido y acotado; caché/coalescing también para Knaben, Black Hole Bay, Torrents-CSV, APiBay y Torznab. |
| Respuestas grandes se comprobaban después de descargarlas enteras | Límite de bytes durante la lectura; se cancela el cuerpo al excederlo, incluso sin `Content-Length`. |
| JSON sin campos esperados, XML de error y páginas genéricas de mantenimiento se aceptaban como vacíos | Validación de estructuras en los adaptadores y señales de búsqueda HTML. Un esquema cambiado puede producir error, no un supuesto «sin resultados». |
| YTS marcaba como verificada una película sin IMDb explícito; TheRARBG confiaba ciegamente en el filtro de su petición | Sin identificación suficiente se aplica título/año. Un pack de TheRARBG con temporada o episodio contradictorios se descarta. `verified` sigue siendo una marca interna de emparejamiento, no prueba de reproducción. |
| Un archivo `Season 1/Example - 02.mkv` podía seleccionarse al pedir temporada 2 | Se comprueban temporadas de archivo/carpeta, etiquetas explícitas y rangos. Un número desnudo no corrige una etiqueta contradictoria. Sin temporada declarada solo se admite la primera, no se adivinan conversiones de numeración absoluta. |
| AniRena/ACG.RIP podían ofrecer un pack aunque no se encontrara el archivo solicitado | Se exige selección de vídeo válida antes de emitir el stream. |
| Torrent9, Torlock y rargb no recibían el episodio desde el orquestador, aunque sus funciones sabían priorizarlo | Se conserva en la consulta interna y la clave de caché; se elimina solo del texto enviado al buscador cuando corresponde. Regresión con 16 filas y máximo 12 fichas. |
| DonTorrent resolvía enlaces relativos contra `placeholder.invalid` | Ahora se resuelven contra el origen de la ficha y se filtran los destinos no permitidos. |
| Mirar únicamente el texto del host no cubría redirecciones, IPv6 o DNS hacia una IP privada | Se valida cada salto y la IP que el socket va a usar, mediante un dispatcher con lookup comprobado. Torznab puede usar una red privada solo por configuración del administrador y no admite redirecciones. |
| El trabajo SHA-256 de DonTorrent podía bloquear el event loop | En el camino HTTP tiene un presupuesto de 500 ms, valida el reto y cede el event loop cada 512 intentos. |
| Un `.torrent` con dos claves `info` podía mezclar el hash de una con los archivos de otra | Se rechazan claves duplicadas, datos sobrantes, listas excesivas y torrents v2 puros sin hash v1 utilizable. |
| El script de auditoría pasaba un wrapper y desactivaba los caminos `fetcher === fetch` | Instrumenta `runtimeFetch` (undici pinneado) con contexto por prueba, conservando dispatcher, DNS validado y gates/cooldowns. La auditoría de red queda explícitamente opt-in. |

También se corrigió un problema lateral en NASA/Europeana: se creaban promesas de red antes de entrar al gate, incluso cuando existía un resultado en caché. Ahora las consultas se crean dentro de la tarea gated.

## Política de transporte

- **Plazo por adaptador:** 12 segundos, incluidos sus pasos y esperas. Metadatos de Cinemeta: 8,5 segundos. Cada operación HTTP tiene un máximo de 8 segundos o el plazo menor que le indique el adaptador. No son 12 segundos para todo el recorrido, que primero obtiene metadatos.
- **Concurrencia por proceso:** 24 operaciones HTTP simultáneas, como máximo 4 por origen; cola global de 256 pendientes. Los gates tienen un máximo de 64 claves pendientes por instancia, además de TTL, intervalo y cupos particulares.
- **Los intervalos son por búsqueda lógica.** Una búsqueda con varias fichas comparte el límite HTTP por origen; no implica una petición cada dos segundos a todas las páginas internas.
- **Cuerpos:** máximo predeterminado de 4 MiB para JSON/binarios; el helper HTML/RSS limita a 2.000.000 bytes. showRSS tiene un límite explícito de 6.000.000 bytes para su feed global. `.torrent`: 4 MiB y hasta 2.000 archivos.
- **Redirecciones:** hasta cuatro saltos comprobados. No se sigue un cambio de origen con credenciales o un envío POST. Torznab no sigue ninguno, para no reenviar la clave.
- **Errores:** un fallo no se guarda como una lista vacía. Los cooldowns/errores negativos conservan su condición de fallo. Un vacío válido de una fuente aplicable sigue contando como respuesta correcta; la política HTTP permite `200` vacío sin caché si otra fuente sí respondió y hubo fallos, y reserva `503/504` para el fallo efectivo total.
- **Seguridad:** URLs HTTP(S), sin credenciales embebidas; destinos públicos por defecto, incluidas las resoluciones DNS. No se desactiva la verificación TLS. `undici` e `ipaddr.js` son dependencias del backend para el dispatcher y la clasificación IPv4/IPv6.

Estas medidas son **locales a un proceso**, no límites distribuidos entre instancias. Tampoco pueden detener por fuerza un transporte personalizado que ignore su contrato de cancelación; el transporte nativo usado por la aplicación recibe la señal.

## Refuerzo adicional de feeds y resultados

- Los adaptadores RSS usan una extracción acotada de entradas: como máximo 6.000.000 bytes por feed, 128.000 bytes por entrada, 8.192 caracteres por etiqueta y 1.000 entradas analizadas. Los límites HTTP por proveedor pueden ser menores. Se ignoran comentarios y CDATA al buscar etiquetas; se rechazan declaraciones DTD y feeds incompletos. No se resuelven entidades externas. Es un extractor especializado, **no un validador XML completo**: puede rechazar feeds con DTD legítimos o formatos distintos de los probados.
- Las filas JSON inválidas se descartan de forma individual en Knaben, Black Hole Bay, Torrents-CSV y APiBay; si todas son inválidas se informa el fallo. El proxy de Cinemeta no cachea HTML ni JSON inválido como éxito. Otros adaptadores mantienen sus propias validaciones.
- Se descartan resultados con hash y magnet contradictorios. Los trackers de red local o IP privadas evidentes se eliminan; esto puede afectar a trackers privados de LAN. No se comprueba el DNS del tracker en el dispositivo del usuario y esta medida no garantiza privacidad frente a pares o trackers públicos.
- La descarga HTTP ya aplicaba límites al cuerpo; los parsers HTML siguen dependiendo de la estructura de cada sitio y deben vigilarse ante cambios. Estas pruebas no comprueban disponibilidad ni reproducción real.

## Revisión por fuente

Todas las filas siguientes tienen una comprobación controlada de ruta/método/parámetros y de error HTTP. No significan «web disponible».

| Fuente | Petición construida | Observación de construcción |
| --- | --- | --- |
| Knaben | `POST api.knaben.org/v1`, JSON `query`, filtros y orden por seeders | Cuerpo JSON, máximo 100 hits, gate añadido. |
| Black Hole Bay | `GET theblackholebay.lol/api/search?q=…&category=200` | Exige `results` como array. |
| Torrents-CSV | `GET torrents-csv.com/service/search?q=…&size=100` | Exige `torrents` como array. |
| APiBay | `GET apibay.org/q.php?q=…&cat=200` | Exige array; filtros finales de título/hash. |
| YTS | `GET …/api/v2/list_movies.json?query_term=tt…` | Solo películas; mirrors y comprobación IMDb. |
| SolidTorrents | `GET solidtorrents.eu/api/v1/search?q=…&sort=seeders` | Título/año o episodio; valida lista y categorías. |
| Bitsearch | `GET bitsearch.eu/api/v1/search?q=…&category=2/3&limit=100` | Película/serie diferenciadas; errores del API no son vacíos. |
| EZTV | `GET eztvx.to/api/get-torrents?imdb_id=…&limit=100&page=1` | Solo series; IMDb numérico. Se limita a la primera página. |
| TheRARBG | `GET /api/torznab` y, para series, `/stremio/stream/series/…json` | Mirrors; preserva resultados parciales y valida identidad/episodio. |
| 1337x | `GET 1337x.to/search/:consulta/1/` + fichas `/torrent/:id/:slug/` | Hasta 12 fichas; valida título/año/episodio y solo emite si la ficha trae un BTIH. No usa cloudscraper ni evade desafíos. |
| TPB.run (`tpbrun`) | `GET tpb.run/search?q=…&cat=200` | Tabla HTML de una petición; usa `dn` del magnet si la celda Name está vacía, valida categorías de vídeo, BTIH, tamaño y seeders. No descarga `.torrent`; disponibilidad en vivo no garantizada. |
| TPB API (`tpb`, opcional) | `GET <TPB_API_URL>?keywords=…&page=1&sort=seeds&category=MOVIES/TV_SHOWS` | Contrato de `tpb-api/api`; categorías 201/205 según `ThePirateBay==1.3.0`. Requiere URL HTTPS configurada y no activa el endpoint antiguo por defecto. |
| CPASBIEN (`cpasbien`, opcional) | `POST <CPASBIEN_BASE_URL>/` con `torrentSearch=…` → `/detail/<id>` → `/get_torrents/<hash>` | Contrato documentado por un tercero, sin sonda propia en vivo. Hasta 6 fichas, mismo origen en redirecciones, BTIH/tamaño/seeds, filtro título/año/episodio y gate ante 429. Sin URL no se consulta. |
| Torrent Indexer / BluDV (`torrentindexer`, opcional) | `GET <TORRENT_INDEXER_URL>?t=movie|tvsearch&…` | Reutiliza Torznab con clave del servidor; requiere instancia autoalojada compatible. No se certifica una instancia pública ni se duplican Magnetissimo u otros indexadores. |
| YourBittorrent | `GET yourbittorrent.com/api/search.json` | `q`, categoría movies/television, sort=seeds, order=desc, limit=50. |
| TorrentFunk | `GET www.torrentfunk.com/api/search.json` | Mismo contrato JSON; rechaza estructura ausente. |
| Youplex | `GET youplex.cc/api/torrents` | Título/año, movies/tv; temporada y `ep`/`episode` para compatibilidad. Exige `torrents` como array y rechaza `success: false`. |
| Nyaa | `GET /?page=rss&q=…`; fallback HTML | Categorías permitidas, hashes RSS/HTML, cooldown de mirrors. |
| nekoBT | `GET nekobt.to/api/torznab/api` | TVDb/TMDb cuando existen; búsqueda textual como alternativa. |
| AnimeTosho | `GET feed.animetosho.net/json?q=…` | Exige array; descarta resultados sin hash válido. |
| SubsPlease | `GET subsplease.org/api/?f=search&tz=UTC&s=…` | Solo series; valida temporada, episodio y descargas. Un objeto vacío es un vacío válido de este API. |
| TokyoTosho | `GET www.tokyotosho.info/rss.php` | `filter=1,7,8,10`, `magnet=1`, `terms`; cupo 30 búsquedas/h por proceso. HTTP 500 se registra como fallo. |
| AniRena | `GET www.anirena.com/rss?q=…` | Hasta dos `.torrent`, derivados de UUID de la ficha. |
| ACG.RIP | `GET acg.rip/.xml?term=…` | Hasta dos `.torrent`, derivados del ID; valida archivo seleccionado. |
| AcgnX | `GET www.acgnx.se/rss.xml?keyword=…` | Magnet e `infoHash` en la propia `<description>`; solo `NyaaAnime`/`NyaaLive`, sin seeders. |
| DMHY (`DMHY_BASE_URL`) | `GET share.dmhy.org/topics/rss/rss.xml?keyword=…&sort_id=2&team_id=0&order=date-desc` | Magnet en `<enclosure>`; tamaño de `length` o `File size : …`. Solo animación, sin `sort_id=31` ni rangos; valida alias `/`, prefijo CJK+romaji, `第N季`/`第N集`. CHT/CHS/简繁 → `[Sub Chinese]`; sin seeders. Gate 2 s / 120 h. |
| Frozen-Layer | `GET www.frozen-layer.com/buscar/descargas/anime/:texto?search=Buscar` | Magnet base32 en la propia tabla; packs verificados con `.torrent` y `fileIdx` (máx. 3). Solo anime, sin API ni fichas. |
| AnimeGarden | `GET api.animes.garden/resources` | Tipo animación, búsqueda o ID Bangumi, pageSize=100 y trackers. |
| Tsukihime | `GET api.tsukihime.org/v1/search/torrents` + `/v1/torrents/:id` | Solo metadata animación; hasta diez detalles y archivo comprobado. HTTP 429 conserva error/cooldown. |
| BT4G | `GET bt4gprx.com/search?q=…&category=movie&orderby=seeders&page=rss` | La categoría está fijada a `movie`; su cobertura actual de series requiere comprobación externa. |
| BTDig | `GET btdig.com/search?q=…&order=0` | Extrae BTIH del magnet o de la ruta; genera un magnet con trackers públicos si solo llega hash. No inventa seeders; el HTML de desafío se registra como fallo. |
| Kickass (clon) | `GET kkat.net/usearch/:consulta/?field=seeders&sorder=desc` (espejos `kickass.ws`, `kickasstorrents.id`, `kickass.bz`, `kick4ss.com`, `kickasst.net`, `thekat.cc`, `kattracker.com`) | Magnet dentro de `mylink.cloud/?url=` en `a[data-download]`: se decodifica en local, sin seguir el intermediario. Tamaño y seeders de la tabla; episodio pedido y packs primero. Desafío o tabla ausente = fallo, no vacío. Gate 2 s / 180 h. |
| BTSOW (`BTSOW_BASE_URL`) | `GET btsow.yachts/search/:texto` + `/magnet/detail/:hash` | Índice DHT: hash, tamaño y fecha en la lista; magnet real, tamaño y ficheros en la ficha (máx. 10). Limpia espacios de ancho cero y `_…_`; descarta adulto antes de abrir fichas; sin seeders. Gate 2,5 s / 120 h. |
| Torrent Kitty | `GET www.torrentkitty.cam/search/:texto/` (espejos `.tv`, `.ink`, `torkitty.com`) | Magnet completo en `table#archiveResult`; el «size» de la tabla es el del `.torrent` y por eso no se publica; recorta la lectura a la tabla y descarta adulto. Gate 2 s / 150 h. |
| Mikan | `GET mikanani.me/Home/Search?searchstr=:texto` | Solo animación; magnet en `a[data-clipboard-text]`, tamaño y fecha en la tabla, sin `.torrent` y sin seeders. CHT/CHS/简繁 → `[Sub Chinese]`. Gate 2 s / 120 h. |
| Trove Search | `GET trovesearch.org/search?q=…&type=magnet` | El HTML de Next.js incrusta el estado RSC (`self.__next_f.push`) con `resource_url` (magnet), `title`, `seed` y `total_size_bytes` por recurso: una petición, sin fichas ni `.torrent`. Deduplica por BTIH, filtra título/año/episodio y añade trackers públicos; un HTML sin recursos ni marca de vacío es un fallo, no un «sin resultados». Gate 2 s / 120 h. |
| TorrentDownload | `GET www.torrentdownload.info/feed?q=…` | RSS con hash/tamaño/seeders cuando constan. |
| TorrentDownloads | `GET www.torrentdownloads.pro/rss.xml` | `type=search`, `cid=4/8`, `search`; película/serie. |
| LimeTorrents | `GET www.limetorrents.fun/searchrss/:consulta/` | Consulta codificada como segmento; filtra categorías. |
| showRSS | `GET showrss.info/other/all.rss` | Solo series recientes; feed único compartido, no búsqueda histórica. |
| Torrentela | `GET torrentela.com/all/torrents/:slug/lang-all.html` | Hasta tres fichas candidatas; hash del detalle. Slug basado en caracteres latinos. |
| RuTor | `GET /search/0/0/010/2/:imdb` o `/search/0/0/100/2/:consulta` | IMDb para películas; título/episodio para series; mirrors. |
| Yggtorrent (`.rest` principal, `.my` respaldo; `YGG_BASE_URL`) | `GET /recherche/:consulta` + `/detail/:id` | Hasta cuatro fichas en el mismo origen; rechaza redirecciones. No es el tracker privado Ygg original. |
| torrent.by | `GET torrent.by/search/?search=…` | Magnets en la lista; no descarga `.torrent`. |
| Torrent9 | `GET www7.torrent9.to/search_torrent/:slug.html` | Hasta doce fichas; episodio solicitado primero. |
| UIndex | `GET uindex.org/search.php?search=…&c=0` | Magnets en la lista; título filtrado posteriormente. |
| Torrentsome (`TORRENTSOME_BASE_URL`) | `GET torrentsome276.com/search/index?keywords=…&search_type=0&order=time&page=1` + `/v/:id` | Hasta 4 fichas en el mismo origen tras filtrar categoría vídeo, título, año y episodio; exige magnet coherente con `Info Hash`. Las visitas no son seeders (`undefined`). KORSUB/`[자막]`/`.smi` → `[Sub Korean]`; `더빙`/obra coreana → `[Korean]`. Gate 2,5 s / 120 h. |
| 52BT (`BT52_BASE_URL`, `BT52_BASE_URLS`) | `GET <espejo>/search-<slug>-1-2-1.html?lang=en` | BTIH de `/hash/<40hex>` en `article.resource-card` (cat. 1 Film & TV), sin fichas; `Size：` opcional y sin seeders inventados. Rota hasta 3 orígenes HTTPS ante 500/anti-bot, nunca ante timeout/cancelación; HTML irreconocible es fallo, no vacío. Gate 2 s / 120 h. |
| RuTracker.ru | `GET https://rutracker.ru/tracker.php` | `f[]=-1`, `nm`, orden y filtros. HTTPS estricto primero; HTTP solo con `RUTRACKER_RU_REQUIRE_HTTPS=0` y ausencia de transporte TLS (nunca por certificado inválido). **No es rutracker.org.** |
| Torlock | `GET www.torlock.com/movie|television/torrents/:slug.html` | Hasta doce fichas; episodio primero. Slug latino. |
| rargb.to | `GET rargb.to/search/?search=…&category[]=movies|tv` + `/torrent/<slug>-<id>.html` | Hasta doce fichas; episodio primero. Distinto de TheRARBG. |
| MejorTorrent | `GET /busqueda/page/1/?q=…` | Títulos alternativos, fichas y `.torrent`, con mirrors. |
| DonTorrent | `POST /buscar`, formulario `valor` | Ficha, reto acotado o enlace directo y `.torrent`; episodios vinculados a su fila. |
| DivxTotal | `GET /?s=…` | Ficha y resolución de `download_tt.php`; solo destinos validados. |
| EliteTorrent | `GET /?s=…` | Ficha con magnet o `.torrent`; episodio/rangos comprobados. |
| HackTorrent | `GET /wp-json/wpreact/v1/search?query=…` | Detalle movie/anime o tabla de serie; IDs/título/año. |
| Pelispanda | `GET /wp-json/wpreact/v1/search?query=…` | Mismo adaptador de motor, con gate y errores independientes. |
| PasateaTorrent | `GET /wp-json/wp/v2/pages|series?search=…` | Campos seleccionados, detalle/descarga y reescritura de hosts heredados conocida. |
| CineCalidad (`CINECALIDAD_BASE_URL`) | `GET www.cinecalidad.my/wp-json/wp/v2/posts?search=…` + `/pelicula/…` + `/protect/ver.php?i=…` | Solo películas; verifica `imdb.com/title/tt…` cuando consta, decodifica en local enlaces envueltos en `?s=` y resuelve magnet en `/protect/ver.php` del mismo origen. Sin seeders. |
| TorrentGalaxy (`TORRENTGALAXY_BASE_URL`) | `GET torrentgalaxy.online/api/rss/search/?q=…` (espejo `.info`) | RSS por palabras clave con `<guid>` (BTIH), tamaño, seeders reales y filtro de categorías; complementa el `imdbid` de `therarbg`. Gate 1 s / 180 h. |
| ExtraTorrent (`EXTRATORRENT_BASE_URL`) | `GET extratorrent.st/search/?srt=added&order=desc&search=…&new=1&x=0&y=0` | Tabla HTML en una petición con magnet, `span.c_tor`, tamaño y `td.sy`/`td.sn` (seeders reales). Gate 1,5 s / 180 h. |
| HDRTorrent (`HDRTORRENT_BASE_URL`) | `GET hdrtorrents.net/index.php?busca=…` + `/*-torrent-download/` | Películas y series en portugués brasileño (`portugues-br` Dublado / Dual Áudio / Legendado); hasta 4 fichas en el mismo origen, comprueba `IMDb` si consta y exige `magnet:?` (hex o Base32). Sin seeders. Gate 2 s / 120 h. |
| 1TamilMV (`TAMILMV_BASE_URL`) | `GET www.1tamilmv.de/search/api/search.php?q=…` (espejo `.fr`) + `/index.php?/forums/topic/<tid>-<slug>/` | Exige `starter_role` y excluye tráilers/canciones; abre hasta 3 temas y extrae magnets con bytes exactos en `xl=` y audio `[Tamil]`/`[Hindi]`/`[English]`. Sin seeders. Gate 1,5 s / 120 h. |
| Torrenttip (`TORRENTTIP_BASE_URL`) | `GET torrenttip256.top/search?q=…&sort=time&page=1` + `/t/:id.html` | Descarta entradas caducadas `[  ]` y categorías no audiovisuales; hasta 4 fichas con `hash:` y `size:`; `[Korean]`/`[Sub Korean]` y sin seeders. Gate 2 s / 120 h. |
| Bangumi.moe (`BANGUMIMOE_BASE_URL`) | `POST bangumi.moe/api/v2/torrent/search` (`{"query":…}`) | Solo animación; JSON v2 con `infoHash`, `size`, `seeders` reales y selección de episodio (`fileIdx`) sobre `content` en packs. Gate 2 s / 120 h. |
| AniLibria (`ANILIBRIA_BASE_URL`) | `GET aniliberty.top/api/v1/app/search/releases?query=…` + `/api/v1/anime/torrents/release/:id` | Solo animación; valida tipo, descarta adulto y comprueba el rango de episodios en `description`, con bytes y `seeders` reales (`[Russian]`). Gate 2 s / 120 h. |
| AniBT (`ANIBT_BASE_URL`) | `GET anibt.net/rss/magnets.xml?q=…` | Solo animación; magnet en `<enclosure>`, `<infoHash>` y `<fileSize>` en bytes, sin lotes ni seeders inventados. Gate 1,5 s / 150 h. |
| ShanaProject (`SHANAPROJECT_BASE_URL`) | `GET www.shanaproject.com/search/?title=…&subber=` + `/download/:id/` | Solo animación; filtra `div.release_block` antes de descargar hasta 2 `.torrent` para calcular `infoHash` SHA-1 y `fileIdx`. Sin seeders. Gate 2 s / 120 h. |
| Torznab opcional | `GET TORZNAB_URL?t=movie|tvsearch&…` | IMDb, título/año, season/ep; clave solo del servidor. Red privada permitida explícitamente; sin redirecciones. |

## Límites que siguen abiertos

1. **Disponibilidad externa:** dominios caducados, cambios de API/HTML, anti-bot, bloqueos geográficos y requisitos de acceso no pueden certificarse con mocks. No se intentó sortear barreras de acceso.
2. **Cobertura, no exhaustividad:** límites de filas, detalles y páginas pueden omitir torrents existentes. showRSS solo sirve novedades; EZTV consulta una página; BT4G y los slugs latinos señalados necesitan contraste con las webs actuales.
3. **Metadatos no son vídeo:** un infoHash válido o un `fileIdx` coherente no demuestran contenido auténtico, peers disponibles, reproducción ni idioma real. El audio/subtítulo de ciertos adaptadores anime todavía comparte etiquetas heredadas; no se verificó ni corrigió aquí esa semántica.
4. **Transporte HTTP legado:** RuTracker.ru sigue configurado con HTTP. No se cambió a otro dominio ni se inventó un endpoint HTTPS sin comprobar su compatibilidad.
5. **Carga de producción:** no se hizo prueba de capacidad multiinstancia. El rate limiting de entrada distribuido (Redis REST) se implementó después de esta auditoría como opción por variables de entorno (ver [operations.md](operations.md)); sigue pendiente probarlo con un Redis real en staging. La caché de respuestas sigue siendo por instancia y por CDN, sin caché distribuida de respuestas.

## Validación final realizada

- Cruce estático del registro actual (28-dic-2026): los **90** proveedores directos por defecto de `addon/config.js` se corresponden con los 86 adaptadores torrent más Archive/LOC/NASA/Europeana, que se despachan por separado en `addon/index.js`; TPB API, CPASBIEN y Torznab (incluido Torrent Indexer) son opcionales y sus handlers están registrados en `addon/sources.js`. De los 86 adaptadores torrent, 12 son addons de Stremio con `/stream/{type}/{imdb}.json` autorizados expresamente por el propietario (Torrentio, Peerflix, TorrentsDB, FreeClaw, Magnetio, Comet, MediaFusion, LatinoBox, TorrentClaw, Meteor, Spanish Streams y StremThru Torz) vía `addon/providers/stremio-addon.js`; `LEGACY_PROVIDERS` mantiene compatibilidad para tokens antiguos sin activar fuentes retiradas, incluido el ID legado `torz`. La excepción HLS FanPelis vive en `addon/fanpelis.js` y `hlsProviders`, separada del registro de torrents. La lista explícita de proveedores del test de orquestación cubre los 90 IDs directos y `test/torrent-requests.test.js` ejercita los contratos de petición de los 86 adaptadores torrent. EXT.to (`extto`, alta del 28-dic-2026) consulta `GET /browse/` y toma el infohash del botón de magnet de la fila o de la ficha pública, sin firmar el AJAX con HMAC/CSRF; TRK (`trk`, alta del 28-dic-2026) busca temas en `/search?sf=titleonly&sr=topics` y lee magnet/hash/tamaño/peers de la ficha `/topic/<id>`, excluyendo su tracker propio con `uk=`; DHT.so (`dhtso`, alta del 28-dic-2026) busca en `/search?q=` y lee magnet y lista de ficheros de `/torrent/<hash>`, ordenando las fichas por observaciones sin presentarlas como seeders; ØMagnet (`0mag`, alta del 28-dic-2026) busca en `/search?q=` y lee magnet/hash/tamaño/fecha de `/!<código>`; TorrentQuest (`torrentquest`, alta del 28-dic-2026) trae el magnet directo por fila en `/search/?q=` con categoría, tamaño, seeders/leechers y edad relativa; DaMagNet web (`damag`, alta del 28-dic-2026, distinto del Torznab opcional `damagnet`) busca en `/?q=` y lee nombre/hash/magnet de la ficha `/<código>`; ver `docs/provider-history.md`.
- Instalación limpia con `npm ci --ignore-scripts --no-audit --no-fund`.
- **269/269 pruebas aprobadas** en la fecha del informe; la revisión anterior a estas dos fuentes registró 660/660. En la revisión del 13 de diciembre, `npm test` aprobó **682/682 pruebas** y `node scripts/http-smoke.js` fue correcto. La verificación actual del 18 de diciembre quedó en **1008/1008 pruebas**, con HTTP smoke correcto (ver [reliability.md](reliability.md)).
- HTTP smoke: rutas, configuración sin selector de proveedores, manifiesto, validación y CORS; usa upstreams simulados y no consulta los sitios de los proveedores.
- `git diff --check` y comprobaciones de sintaxis de los módulos: correctos en la verificación final. Sin avisos de listeners o rechazos no manejados en la ejecución final.
- Transporte nativo y dispatcher comprobados con un GET a `api.github.com`: HTTP 200. En este sandbox fue necesario usar la CA del sistema (`node --use-system-ca`) para validar su cadena TLS; no se desactivó TLS ni se alteró su validación en el proyecto.
- No se ejecutó la auditoría opt-in de las 54 fuentes. Una sonda de candidatos en GitHub Actions consultó páginas públicas fijas de 1337x y BTDig; ambas dieron los bloqueos descritos en [provider-history.md](provider-history.md). Para DMHY, Torrentsome, 52BT, Kickass, BTSOW, Torrent Kitty y Mikan se leyeron el RSS/buscador/ficha servidos el 10-12-2026 mediante el lector de páginas (52BT devolvió HTTP 500 en los subdominios probados) y se contrastaron los selectores con definiciones públicas mantenidas; el `curl` directo del sandbox corta TLS hacia esos hosts. Ni esa muestra ni los mocks acreditan disponibilidad sostenida, reproducción o capacidad bajo carga.

## Cómo comprobarlo

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
node scripts/http-smoke.js

# Solo en un entorno autorizado con salida a las fuentes; no se ejecutó en esta revisión.
LIVE_PROVIDER_AUDIT=1 AUDIT_GROUP=0 node scripts/providers-live-audit.js
# Repetir con AUDIT_GROUP=1, 2 y 3.
```

La auditoría de red también se puede iniciar manualmente con el workflow correspondiente. No se dispara al hacer push. Consulta índices y puede leer metadatos `.torrent`, pero no reproduce ni descarga vídeo. El resultado debe interpretarse por tipo de contenido y fecha; cero hashes por sí solo no demuestra una caída.
