# Historial de investigación de proveedores

> Registro heredado del repositorio. Estas notas recogen comprobaciones anotadas anteriormente, no repetidas ni verificadas en esta revisión. **No prueban disponibilidad actual, reproducción ni ausencia de anuncios.** No deben convertirse en garantías de la interfaz.

## Servidores que pasaron la prueba del 23 de noviembre de 2026

Solo se incluyen proveedores que pasaron aquella prueba en esa fecha: **sin anuncios ni popups**, **iframe permitido** y **reproductor cargando**. Es una foto de ese día, no una garantía actual (ver la advertencia inicial).

| Servidor | Idiomas | ID | Notas |
| --- | --- | --- | --- |
| **PlayLatinSRC** | Latino, Castellano, Subtitulado | IMDb | Selector de idioma y servidores (Dropload, Supervideo, Doodstream, Mixdrop). En series abre la lista de episodios |
| **EmbedWave** | Español, Latino, Subtitulado, VO | TMDb | API gratuita sin anuncios inyectados, multi-servidor con cambio en vivo |
| **BingeAPI** | Español, Latino, Subtitulado, VO | IMDb | +100.000 películas y +540.000 episodios, 12 servidores con conmutación automática |
| **VidCore** | Español, Subtitulado, VO | TMDb | Player 4K sin anuncios, subtítulos en 30+ idiomas y audio en español |

### Proveedores descartados al buscar fuentes nuevas (dic. 2026)

#### Turquía

Las webs turcas de referencia son **trackers privados con invitación o solicitud**, así que no sirven para un addon público (no se puede automatizar el acceso ni depende de una cuenta del usuario):

| Fuente | Tipo | Estado |
| --- | --- | --- |
| BiTTuRK (`bitturk.net`) | Privado, invitación | Activo. **Comprobado en su formulario**: «Üyelikler kapalıdır… davetiyenizin olması gereklidir» (registro cerrado, solo invitación) |
| Turktorrent (`turktorrent.us`) | Privado, invitación | Activo; abre **solicitud** con aprobación manual, sin registro libre |
| HDTurk (`hdturk.club`) | Privado, invitación | Activo, vetado |
| TurkSeed (`turkseed.com`) | Privado, invitación/solicitud | Activo (`trendfilm.net` redirige aquí); solicitud con aprobación manual y cupo |
| TOrrent-tuRK (`torrent-turk.de`) | Privado, invitación | Activo, vetado |
| TurkNova (`turknova.net`) | Privado | **Cerrado** tras ~10 años; hay un `turknova.org` sin relación verificada |
| TorrentMafya (`torrentmafya.org`) | Antiguo público | **Muerto**: el dominio es hoy un casino indonesio |
| FilmTorrentIndir | Antiguo público | **Muerto**: no responde |
| TorrentHane | Antiguo público | **Muerto**: no responde |
| TorrentOyunIndir | Público | Solo **juegos**, no películas ni series |

Lo que sí hay en abierto es **streaming en turco** (hdfilmcehennemi, dizipal, filmekseni, siyahfilm…): funcionan con su propia web y no ofrecen API por IMDb/TMDb, sino reproductores propios con varios hosts. Integrarlos exigiría imitar su reproductor y quedan fuera del alcance del addon de torrents; además, el reproductor web que ya incluye el proyecto está pensado para *spanish* y no para doblaje turco.

**Conclusión técnica:** el contenido turco no vive en trackers públicos. Knaben (ya integrado) solo indexa trackers públicos, y una búsqueda real de `turkce dublaj` devuelve **4 resultados de 2009-2011 con 0 seeders**. Las películas turcas sí aparecen en YTS (`Bildigin Gibi Degil`, 2024) y los releases `MULTI`/`MULTi14` pueden llevar pista turca, pero nada de eso lo aporta una «fuente turca»: ya se consulta hoy.

**Otros candidatos ya investigados:**

- **MagnetDL**: el dominio murió el 11-11-2026 y redirige a un clon sin API de búsqueda. No se reintenta.
- **AniDex**: la tabla de resultados tiene la estructura conocida (magnet + seeds en `td`), pero `anidex.info` y su espejo `.moe` devuelven HTTP 500 tras el cortafuegos de la web desde este entorno. Queda pendiente de verificar antes de integrarlo.
- **GranTorrent** (`grantorrent.foo`): está viva y tiene búsqueda WordPress (`?s=`), pero sus descargas pasan por un dominio externo ofuscado con doble base64 + ROT13. Se puede descifrar, pero depende de un tercero que cambia a menudo: demasiado frágil frente a las fuentes directas. Descartado por ahora.
- **Sinsitio / ZonaLeros**: la primera es sobre todo juegos y está en listas de reputación dudosa; la segunda es de juegos, no de películas.
- **Pelispanda**: el dominio `.com` ya lleva a un portal de películas sin torrents propios; se mantiene la integración existente en `.org`.
- **Nyaa, Torrents-CSV, Knaben, RuTracker, AniRena, ACG.RIP**: siguen vivos, pero ya estaban integrados antes de esta prueba.
- **AcgnX (`acgnx.se`)**: comprobado el 9-12-2026. El RSS global solo lista novedades, pero `rss.xml?keyword=<título>` sí filtra y trae magnet con BTIH, tamaño y categoría, así que se integró como fuente de anime (ver [reliability](reliability.md)).

#### feeds RSS rusos propuestos el 9 de diciembre de 2026

Dos feeds RSS de trackers rusos que llegaron como candidatos. **Ninguno se integró**: ambos publican solo novedades de catálogo y ninguno entrega el `infoHash` ni el magnet, que es lo mínimo que un stream de Stremio necesita.

| Fuente | Tipo | Estado |
| --- | --- | --- |
| **fast-torrent.ru** (`/feeds/rss/`) | Público ruso, motor DLE | El feed solo lista estrenos con sinopsis, carátula y enlace a la ficha: **sin tamaño, sin hash, sin magnet y sin `<enclosure>`**, y sin parámetro de búsqueda. Además, el resto del dominio responde **HTTP 500** desde este entorno (`/`, `/film/<slug>.html` y todos los intentos de búsqueda, incluido `index.php?do=search`). Descartado: no hay búsqueda ni forma de obtener el `.torrent`. |
| **bitru.org** (`rss.xml?content=torrents&category=movie`) | Público ruso | El feed es una lista de novedades **por categoría**: ignora `search` (probado con `search=`, `name=` y en el propio `browse.php`) y sus items no incluyen hash ni magnet. La ficha sí aporta título original, año, tamaño, seeders/pares e incluso el ID de IMDb, pero el magnet y el `.torrent` están en `download.php?id=…`, detrás de un **reto JavaScript de Cloudflare** («Performing security verification»). Descartado: resolverlo exigiría sortear la protección anti-bot, algo que el addon no hace (detecta el reto y lo reporta como fallo). |

El hueco ruso ya está cubierto por **RuTor** y **RuTracker.RU**, que sí publican magnet o `.torrent` y permiten buscar por título o IMDb.

#### Frozen-Layer propuesto el 10 de diciembre de 2026

La propuesta llegó con dos URLs: la página de descargas y su feed RSS. **Se descartó el feed y se integró la tabla HTML** (adaptador `frozenlayer`, 44.º, solo anime).

| Fuente | Estado | Motivo |
| --- | --- | --- |
| `/descargas/feed` (RSS 2.0) | **Descartado** | Cada `<item>` solo trae `title`, `link` y `description` (sinopsis con `<br>`): ni magnet, ni `infoHash`, ni tamaño, ni `<enclosure>`, ni parámetro de búsqueda. Publica únicamente los ~20 aportes más recientes. No puede producir un stream de Stremio. |
| `/buscar/descargas/<categoría>/<texto>?search=Buscar` (tabla HTML) | **Integrado** | Cada fila trae magnet con btih **base32** (y el `.torrent`), título, fansub, fecha, tamaño y pares. Una petición por consulta, sin fichas. Se filtran las filas de «Descarga Directa», que no tienen torrent. |

- **Lo que la web no publica:** API, búsqueda por IMDb/TMDb, temporadas y resolución en la tabla. Titula en romaji («Kamonohashi Ron no Kindan Suiri»), así que el emparejamiento con el nombre de Cinemeta solo funciona cuando coinciden; se compara la cabecera del título token a token para no servir «Naruto Shippuuden» al pedir «Naruto».
- **Packs:** el grueso del catálogo son packs con rango declarado («Episodio 1 al 26», «OVA 01 al 11»). Se aceptan solo si el rango contiene el episodio, la temporada declarada no lo contradice y el `.torrent` (lector bencode propio) tiene el archivo de ese capítulo; si no, la ficha se descarta en silencio en vez de ofrecer otro episodio.
- **Comprobación:** la estructura de la tabla y los magnets se leyeron de la web servida el 10-12-2026 (1191 resultados para `naruto`, con magnet y pares). El dominio **no es alcanzable desde el entorno de trabajo** —el TLS se corta—, así que el contrato del `.torrent` y el de la búsqueda quedan pendientes de confirmar en el despliegue. También hay una definición mantenida de Prowlarr (`frozenlayer.yml`) que documenta la misma ruta y los selectores de la tabla.
- **Derechos:** es un índice de fansubs con subtítulos en español. El addon solo devuelve magnets de trackers públicos; no aloja ni sube nada.

#### made2seed.org propuesto el 10 de diciembre de 2026 — evaluado, no integrado

`made2seed.org` es un catálogo privado (una sola persona, sin cuentas ni anuncios, con Cloudflare delante) que cruza fichas de TMDb con magnets de fuentes públicas —YTS, EZTV y buscadores de trackers— y publica seeds, peers y tamaño reales. El emparejamiento habría sido el mejor del addon, pero la fuente no se puede consumir sin saltarse las normas del proyecto. Se probó a fondo, incluida la vía `/ajax/`, y no quedó salida:

| Lo que sí funciona | Detalle |
| --- | --- |
| Búsqueda por ID de IMDb | `GET /search?q=tt0848228` devuelve **una sola ficha exacta** (`The Avengers (2012)`), sin ambigüedad de título ni año. Ninguna otra fuente del addon lo hace. |
| Datos de la ficha | Página por título (`/movies/<slug>-<año>`, `/series/<slug>-<año>`) con secciones por calidad, tamaño, salud del enjambre y **seeds y peers reales**. |
| Rutas permitidas | `robots.txt` solo veta `/admin`, `/ajax/`, `/catalogue-archive` y `/shield/`: búsqueda, fichas y `/torrent/<hash>.torrent` están permitidas. |

| El bloqueo | Detalle |
| --- | --- |
| Los magnets no están en el HTML | La ficha es una app Alpine.js: el servidor manda nombre, tamaño, seeds y peers, pero el `href` del magnet y el enlace al `.torrent` se construyen en el navegador. Una sonda en el HTML servido no encuentra ni un `magnet:` ni un `/torrent/<hash>.torrent`: sin JavaScript no hay `infoHash`. |
| `/ajax/` no ofrece un contrato usable | `/ajax/search` existe y responde JSON (`{"status":"error","message":"No results"}` con cualquier parámetro probado), pero no devuelve magnets y su contrato no es público; el prefijo está además reservado en `robots.txt`, el mismo motivo por el que se descartó la descarga `/d/` de torrent.by. |
| Cloudflare frena a los servidores | La sonda desde un runner de GitHub recibió **HTTP 503 con «checking your browser»** en `/search`. Aunque hubiera endpoint, el addon se quedaría sin datos o dependería de vencer el desafío, y el proyecto tiene una norma explícita de **no evasión** (`scripts/public-provider-probe.js`). |
| Duplicaría lo ya indexado | Sus magnets vienen de YTS, EZTV y buscadores que el addon ya consulta: casi todo serían hashes repetidos, con la única ventaja de la curación y los pares verificados. |

**Comprobación:** buscador y fichas leídos de la web servida el 10-12-2026; la prueba de extremo a extremo se hizo en CI (`.github/workflows/web-candidates.yml`), donde el sitio desafió al runner. El dominio no es alcanzable desde el entorno de desarrollo, y el caso queda en `scripts/web-candidates-smoke.js` para ver si algún día deja de estar protegido o publica un feed. Si eso pasa, el emparejamiento por IMDb ya está resuelto y bastaría con leer los hashes del HTML.

#### Candidatos de indexadores examinados el 10 de diciembre de 2026

La sonda pública sin cookies, proxy ni evasión (`web-candidates.yml`, [ejecución 48576074643](https://github.com/noe359866-code/streamflix-web123/actions/runs/48576074643)) no demostró que ningún candidato nuevo sea utilizable en vivo; las dos fuentes añadidas a petición del usuario no se consideran verificadas:

| Candidato | Observación puntual | Decisión |
| --- | --- | --- |
| **BTDig** | La búsqueda de `Sintel` respondió HTTP 200 con 59.119 caracteres, pero no apareció ningún magnet/hash y el HTML activó el detector de posible desafío o bloqueo. | Añadido a petición del usuario con búsqueda directa; no intenta resolver el desafío y puede no devolver resultados. |
| **1337x** | La búsqueda de `Big Buck Bunny` y una ficha pública fija respondieron HTTP 403 de Cloudflare; cero magnets y hashes. | Añadido a petición del usuario con búsqueda y fichas directas; no sortea Cloudflare y puede no devolver resultados. |
| **DMHY RSS** | HTTP 200, XML y un item para la consulta fija. La sonda cuenta items, pero no comprueba si cada uno trae magnet, `infoHash` o un `.torrent` descargable. | Pista para una revisión posterior, todavía no valida un stream. |
| **Mikan RSS** | HTTP 200, XML y un item; igual que DMHY, no se verificó hash/magnet ni descarga `.torrent`. | Pista para una revisión posterior, todavía no valida un stream. |
| **Bangumi.moe RSS** | HTTP 200, XML y cero items para esa consulta. | Resultado inconcluso, no se integra. |

**Resultado:** a petición del usuario se añadieron solo **1337x** y **BTDig** al registro predeterminado. Las implementaciones usan peticiones HTTPS directas, validan los resultados y conservan el diagnóstico de error si llega un desafío; no usan cookies, proxies ni evasión. Las pruebas locales usan HTML simulado, por lo que no invalidan los bloqueos observados en la sonda ni certifican disponibilidad en vivo. Los adaptadores de código encontrados para **The Pirate Bay, TorrentProject y Zooqle** siguen siendo pistas sin una búsqueda actual que demuestre un hash utilizable; no se añadieron.

#### Trove Search aprobado el 11 de diciembre de 2026 — integrado (50.º)

A petición expresa del usuario («nos sirve») se integra `https://trovesearch.org/` como buscador de magnets (adaptador `trove`, 50.º). El entorno de trabajo no conecta por TLS con el host (el `curl` directo se corta), así que la página se leyó a través de un lector HTTP externo el 11-12-2026.

| Fuente | Contrato usado | Comprobación del 11-12-2026 |
| --- | --- | --- |
| **Trove Search** | `GET /search?q=<texto>&type=magnet` (HTML de Next.js). El servidor incrusta el estado de React en `self.__next_f.push`: cada recurso trae `resource_id`, `resource_kind: "magnet"`, `resource_url` con el magnet completo, `title`, `seed` y `total_size_bytes`. Una petición por consulta: sin fichas, sin `.torrent`, sin API pública (las rutas `/api/...` responden 404). | Lecturas reales de `?q=matrix`, `?q=sintel&type=magnet` y `?q=big+buck+bunny`: 20 recursos por página con hash, tamaño y seeders (p. ej. `08ada5a7a6183aae1e09d831df6748d566095a10`, «Sintel», 11 seeds). La ficha `/r/<id>` solo repite el magnet sin `tr`, por eso se reconstruye con los trackers públicos. Sin autenticación; `robots.txt` publica `Allow: /`. El resultado mezcla ruido (cursos, ASMR, packs) y fichas para adultos que el buscador devuelve incluso con consultas sin sentido (códigos JAV, «OnlyFans»), así que se descartan por etiqueta antes de comparar título/año/episodio con `matches`, igual que en el resto de fuentes. |

- **Lo que la web no publica:** búsqueda por IMDb/TMDb, temporadas explícitas ni resolución en el listado. `type=magnet` limita a magnets, pero no hay filtro por categoría ni idioma.
- **Tamaño:** una página de 20 recursos ronda 0,7 MB de HTML (el estado RSC duplica el listado en el DOM y en el payload). El lector admite hasta 2,5 MB y el transporte corta en 4 MiB; una página mayor se registra como fallo, no como vacío.
- **Riesgo:** es un agregador de terceros con caché de CDN (`cf-cache-status`) y su estructura es un payload de Next.js que puede cambiar sin aviso. El adaptador trata un HTML sin recursos ni marca `results-no-results` como fallo de esquema, no como búsqueda vacía, y un desafío de Cloudflare se registra como error aislado. Pruebas herméticas con fixture en `test/trove.test.js` y contrato de ruta en `test/torrent-requests.test.js`.

### Descartados en la prueba (servidores de streaming)

- **UnLimPlay**: muestra prerroll ("Anuncio 1 de 1") a pesar de anunciar "sin publicidad".
- **Embed69, 2Embed, VidSrc (todos los dominios), Vidlink, Videasy, AutoEmbed, Embed.su**: anuncios, popups o popunders.
- **MultiEmbed Clean**: HTTP 500 en el momento de la prueba.
- **VidSrc.pm**: dominio caído (404).

Los dominios y la disponibilidad cambian con frecuencia; si un servidor deja de cargar, se puede probar otro desde el reproductor.


#### DMHY, 52BT y Torrentsome aprobados el 10 de diciembre de 2026 — integrados (47.º–49.º)

A petición expresa del usuario («nos sirve») se integran `https://share.dmhy.org/topics/rss/rss.xml` (adaptador `dmhy`, 47.º), `https://torrentsome276.com/` (`torrentsome`, 48.º) y `https://7e1o9rbz.529075.xyz/` (**52BT**, `bt52`, 49.º).

| Fuente | Contrato usado | Comprobación del 10-12-2026 |
| --- | --- | --- |
| **DMHY / 動漫花園** | `GET /topics/rss/rss.xml?keyword=<título>&sort_id=2&team_id=0&order=date-desc`; magnet de `<enclosure url>`, tamaño de `length` o `File size : …`. Solo animación (`sort_id=2`, nunca `31` packs), sin fichas ni `.torrent`. | El RSS responde con items reales (`zh-cn`, títulos `[Grupo] 中文 / Romaji - NN`, enlaces `http://share.dmhy.org/topics/view/…`). `curl` directo desde el sandbox corta TLS; el formato de `<enclosure>` se contrastó con `Nahuimi/rss2pan` (`src/rss_site/dmhy.rs`). |
| **Torrentsome / 토렌트썸** | `GET /search/index?keywords=<texto>&search_type=0&order=time&page=1` → `div.topic-item`; hasta **4** fichas `/v/<id>` mismo origen con `magnet:` + `Info Hash`, `<h1 class="text-base">` y `Total Size`. | Buscador y ficha `/v/312468` (`Striking Rescue`, `Info Hash: 24f17fd0…a15b`, `Total Size: 4.6GB`, magnet directo y `.smi` aparte) leídos en vivo. La búsqueda devuelve ruido parcial (`Cave.Rescue.2022…`), por eso se filtra antes de abrir fichas. Los números grandes del listado (`2,097`) son **visitas**, no seeders. El dominio numérico rota (`tzip.top`) → `TORRENTSOME_BASE_URL`. |
| **52BT** | `GET /search-<slug>-1-2-1.html?lang=en` (cat. `1` Film & TV, orden `created`) → `article.resource-card` con `/hash/<40hex>`, `Added：` y `Size：`; magnet construido localmente, sin fichas. | **Bloqueo externo:** `7e1o9rbz.529075.xyz`, `is290ll2.529075.xyz` y `kpjcy8rw.529075.xyz` devolvieron **HTTP 500** en las sondas con `/search-<q>-1-2-1.html?lang=en` (las definiciones mantenidas anotan `Internal Server Error` y posible reto FlareSolverr). Ruta y selectores contrastados con definiciones públicas (`52bt.yml`). El subdominio rota semanalmente en `529075.xyz`/`529076.xyz` (direcciones en `https://www.52btbt.icu/`) → `BT52_BASE_URL` / `BT52_BASE_URLS`. No se integra FlareSolverr ni evasión: el 500 queda aislado como fallo de esa fuente. |

Reglas comunes: solo HTTPS (un override `http://` desactiva el origen), `seeders: undefined` en las tres (no se copia el `seeders: 1` fijo de Jackett), CHT/CHS/简繁 → `[Sub Chinese]` y KORSUB/`[자막]`/`.smi` → `[Sub Korean]` (subtítulos, nunca audio); audio chino/coreano solo ante marca explícita de doblaje o categoría doméstica coreana. Pruebas herméticas en `test/cjk-providers.test.js` y contratos de ruta en `test/torrent-requests.test.js`.

### Candidatos con API, XML/JSON o índice DHT sondeados el 12 de diciembre de 2026 (sin integrar)

A petición del usuario («busca proveedores con DHT o con apis, xml, json y mas») se revisaron índices DHT, agregadores y feeds que **no** estaban en el registro. La tabla es la evidencia de la revisión; de ella se integraron Kickass, BTSOW, Torrent Kitty y Mikan con la respuesta expresa del usuario (apartado siguiente). Las lecturas se hicieron con el lector de páginas de este entorno (el `curl` del sandbox corta TLS contra casi todos estos hosts), así que describen el HTML/XML servido ese día y no garantizan disponibilidad futura.

| Fuente | Tipo | Contrato comprobado | Campos del listado | Riesgo | Veredicto |
| --- | --- | --- | --- | --- | --- |
| **Kickass Torrents (clon)** `kkat.net`, `kickass.ws`, `kickasstorrents.id`, `kickass.bz`, `kick4ss.com`, `kickasst.net`, `thekat.cc`, `kattracker.com` | HTML | `GET /usearch/<q>/?field=seeders&sorder=desc`; una sola petición. Filas de `table.data`, título y ficha en `a.cellMainLink`, tamaño/edad/seeders/leechers en `td:nth-child(2..5)`. El magnet viene dentro de un enlace `a[data-download]` con forma `https://mylink.cloud/?url=<magnet urlencoded>`: se decodifica en local, sin segundo viaje. | magnet, hash, tamaño, seeders, leechers, fecha | Clon con muchos dominios y publicidad; algunos enlaces traen trackers truncados (`…/announc`), así que hay que sanearlos y añadir `PUBLIC_TRACKERS`. La categoría `category:tv` no filtra de forma fiable. | **Mejor candidato:** es el único que entrega magnet, hash, tamaño y seeders en una sola respuesta. |
| **BTSOW** `btsow.yachts` (`btsow.com` redirige ahí) | índice DHT, HTML | `GET /search/<q>` → filas con `/magnet/detail/<40-hex>`, `Size:` y `Convert Date:`. La ficha `/magnet/detail/<hash>` devuelve el magnet completo (`xt=urn:btih:…&dn=…`, sin `tr`), número de ficheros, tamaño real y tabla de archivos. Sin API (`/api/…` da 404). | hash, tamaño, fecha; magnet y tamaño real solo en la ficha | Dos peticiones por resultado si se quiere magnet; sin seeders; títulos con espacios de ancho cero y `_…_` que hay que limpiar; el listado inyecta una lista de búsquedas adultas (códigos JAV) y resultados para adultos → filtro previo obligatorio. | **Segundo candidato:** contenido DHT que no cubren los índices actuales, a cambio de una petición extra y limpieza de títulos. |
| **Torrent Kitty** `torrentkitty.cam`, `torrentkitty.tv`, `torrentkitty.ink`, `torkitty.com` | índice DHT, HTML | `GET /search/<q>/` → tabla `#archiveResult`; cada fila enlaza a `Detail` → `/information/<40-hex>` y trae el magnet completo con trackers en el enlace `Open`. Una sola petición. | magnet, hash, fecha | El «tamaño» del listado es el del `.torrent` (p. ej. `8.39 mb` para un contenido de `8.40 GB`), así que el tamaño real exige abrir la ficha; sin seeders; la barra lateral inyecta búsquedas para adultos y anuncios. | **Tercer candidato:** magnet al instante, pero habría que dejar el tamaño vacío o pagar una ficha por resultado. |
| **Mikan** `mikanani.me` | HTML (anime chino) | `GET /Home/Search?searchstr=<q>` → `table.table-striped tbody tr`; título y ficha `/Home/Episode/<40-hex>`, descarga `/Download/<AAAAMMDD>/<40-hex>.torrent`, magnet en `a[data-clipboard-text]` (contrato de las definiciones de Jackett y Prowlarr). La ficha del episodio repite el magnet completo con trackers. | hash, magnet, tamaño, fecha | Solo animación con subtítulos chinos y sin seeders. **AnimeGarden ya agrega Mikan**, así que el valor marginal es bajo. | Pista válida solo si se quiere el índice directo de Mikan; no como prioridad. |
| **EXT Torrents** `ext.to` | HTML + AJAX JSON | `GET /browse/?q=<q>&cat=2&sort=seeds&order=desc` con nombre, tamaño, ficheros, edad, seeds, leechs y origen. El listado **no** trae magnet: se pide a `POST /ajax/getSearchMagnet.php` firmando `hmac = sha256(torrent_id|timestamp|pageToken)` y el `csrf-token` de la página. | tamaño, ficheros, edad, seeders, leechers | Cloudflare y firma dinámica: Jackett retiró su indexador en enero de 2026 («using JS again to generate magnets»). | Descartado por fragilidad: depende de dos tokens y de un algoritmo que cambia sin aviso. |
| **TheRARBG / torrentgalaxy (clon)** `torrentgalaxy.one`, `torrentgalaxy.info` | HTML con magnets | `GET /get-posts/keywords:<q>/` → `div.tgxtablerow` con `magnet:` en línea, `Health [seeds/leech]`, tamaño, categoría y fecha. Es el mismo software de TheRARBG, que ya está integrado por Torznab `/api/torznab`. | magnet, seeders, leechers, tamaño, fecha | Solapamiento alto con `therarbg`; solo aportaría si su Torznab falla. | Complemento de respaldo, no una fuente nueva mientras TheRARBG responda. |

**Descartados en esta ronda (con motivo comprobado):**

- **Academic Torrents** (`academictorrents.com`): su API v2 solo registra y recupera entradas **por infohash** (`/apiv2/entry/<hash>`), no busca. La única vía de búsqueda es descargar `database.xml` (volcado nocturno de toda la base) y buscar en local: fuera del alcance de un addon que consulta por título.
- **AniDex**: sigue devolviendo HTTP 500 en `/api/torznab/…` y en el buscador, igual que en la revisión del 11-12-2026.
- **TorrentProject**: `torrentproject.se` ya no es un índice; el dominio sirve hoy una página de casinos sueca.
- **Zooqle**: sin respuesta del lector; no se puede verificar, no se integra a ciegas.
- **Linuxtracker**: la búsqueda funciona y expone seeds/leech, pero solo distribuciones Linux; no aporta a películas ni series.
- **iDope**: documentado arriba; Cloudflare impide verificarlo.

**Nota de mantenimiento (no es un proveedor nuevo):** la base pública de TokyoTosho puede haber cambiado de dominio a `www.tokyo-tosho.net`, porque `tokyotosho.info` empieza a redirigir a una comprobación de Cloudflare. El RSS de `.info` respondió hoy con magnets, así que no se toca el endpoint; queda anotado por si falla.


#### Kickass, BTSOW, Torrent Kitty y Mikan aprobados el 12 de diciembre de 2026 — integrados (51.º–54.º)

Tras presentar la tabla anterior con los contratos verificados, el usuario pidió integrar **Kickass (clon) + BTSOW + Torrent Kitty** y, además, **Mikan** pese a que AnimeGarden ya lo agrega. Los cuatro se añaden al registro predeterminado.

| Fuente | Contrato usado | Comprobación del 12-12-2026 |
| --- | --- | --- |
| **Kickass (clon)** | `GET /usearch/<consulta>/?field=seeders&sorder=desc`; espejos `kkat.net`, `kickass.ws`, `kickasstorrents.id`, `kickass.bz`, `kick4ss.com`, `kickasst.net`, `thekat.cc`, `kattracker.com`. El magnet está en `a[data-download]` con forma `https://mylink.cloud/?url=<magnet urlencoded>`; se decodifica en local, sin seguir el intermediario. | Búsquedas reales `matrix` y `severance category:tv`: la tabla devuelve magnet, tamaño (`4.6 GB`), edad y columnas `seed`/`leech` (149/39, 91/47…). Algunos magnets traen trackers truncados (`…/announc`), así que se sanean y se añaden los públicos. `kickasstorrents.id` respondió con la misma tabla; `kickass.ws` falló en el lector ese día y queda como espejo. |
| **BTSOW** | `GET /search/<texto>` → enlaces `/magnet/detail/<40-hex>`, `Size:` y `Convert Date:`; la ficha `/magnet/detail/<hash>` entrega el magnet completo (`xt=urn:btih:…&dn=…`, sin `tr`), `Content Size` y la tabla de ficheros. | Lectura real de `?search=severance`: 20 filas con hash, tamaño y fecha. Los títulos llevan espacios de ancho cero (`&#8203;`/literal) y `_…_` de resaltado; se limpian antes de comparar. El listado está dominado por búsquedas y resultados para adultos, así que se descartan **antes** de abrir fichas (máx. 10) y sin seeders que inventar. |
| **Torrent Kitty** | `GET /search/<texto>/` → `table#archiveResult`; cada fila trae el magnet completo con `dn` y trackers en el enlace «Open» y el hash en «Detail». | Lecturas reales de `matrix` y `frieren`: el magnet ya viene en la lista (una petición). El «size» de la tabla es el del `.torrent` (`8.39 mb` para un contenido de `8.40 GB`), así que **el tamaño se deja vacío** por decisión del usuario en vez de mostrar un dato falso; el tamaño real exige abrir `/information/<hash>`, que no se usa. La barra lateral inyecta búsquedas adultas: se recorta la lectura a la tabla y se filtra el título. |
| **Mikan** | `GET /Home/Search?searchstr=<texto>` → `table.table-striped`; título y ficha comparten `/Home/Episode/<40-hex>`, magnet en `a[data-clipboard-text]` («复制磁连»), tamaño y fecha en celdas. | Lectura real de `searchstr=frieren`: 20 filas con magnet completo, tamaño (`7.6GB`) y fecha. La ficha del episodio repite el mismo magnet con sus trackers. Solo animación (`isAnimationMeta`) y validación con `filterAnimeItems`. CHT/CHS/简繁/双语 → `[Sub Chinese]`; sin seeders (las definiciones públicas fijan `1`, aquí se deja ausente). |

**Reglas comunes:** solo HTTPS; magnets saneados con los trackers públicos; un desafío de Cloudflare, una tabla irreconocible o una ficha sin magnet se registran como fallo de esa fuente (nunca como «sin resultados»); los cuatro se prueban herméticamente con fixtures (`test/kickass.test.js`, `test/btsow.test.js`, `test/torrentkitty.test.js`, `test/mikan.test.js`) y con contratos de ruta en `test/torrent-requests.test.js`. El `curl` del sandbox sigue sin conectar por TLS con estos hosts; las lecturas se hicieron con el lector de páginas del entorno.

**Descartados en la misma tanda (motivo comprobado):** **EXT Torrents** (`ext.to`) firma cada magnet con `sha256(torrent_id|timestamp|pageToken)` desde un AJAX y Cloudflare (Jackett retiró su indexador en enero de 2026); **TheRARBG/torrentgalaxy clone** (`torrentgalaxy.one`, `.info`) es el mismo software que el `therarbg` ya integrado por Torznab; **Academic Torrents** solo ofrece `/apiv2/entry/<infohash>` y un volcado `database.xml`, sin búsqueda; **AniDex** sigue con HTTP 500; **TorrentProject** sirve hoy una web de casinos; **Zooqle** no respondió al lector; **Linuxtracker** solo distribuciones Linux.

### Ampliación multilingüe, internacional y anime del 13 de diciembre de 2026 — integrados (55.º–64.º)

A petición del usuario («ademas añade +proveedores») se sondearon en vivo nuevos trackers públicos por HTTPS cubriendo cine/TV general, español latino, portugués brasileño (`portugues-br`), audio indio/inglés (`tamil`/`hindi`), coreano y anime, descartando cualquier sitio con acortador externo obligatorio, desafío JS, proxy bloqueado o falta de magnet/`.torrent` verificable.

| Fuente | Contrato usado | Comprobación del 13-12-2026 |
| --- | --- | --- |
| **TorrentGalaxy (RSS)** (`torrentgalaxy.online`, espejo `.info`; `TORRENTGALAXY_BASE_URL`) | `GET /api/rss/search/?q=<consulta>` (por título/episodio, complementando la búsqueda `imdbid` de `therarbg` que omite aportes sin etiqueta IMDb). | Feed RSS en una sola petición con `<title>`, `<guid>` (BTIH 40-hex), `<category>` y `<description>` (`11.9 GB - 39 seeders`). Descarta categorías no audiovisuales y adulto. |
| **ExtraTorrent** (`extratorrent.st`; `EXTRATORRENT_BASE_URL`) | `GET /search/?srt=added&order=desc&search=<palabras.con.puntos>&new=1&x=0&y=0`. | Tabla HTML en una sola petición con `magnet:?xt=urn:btih:…`, categoría `span.c_tor`, tamaño y `td.sy`/`td.sn` (seeders reales). |
| **CineCalidad** (`www.cinecalidad.my`; `CINECALIDAD_BASE_URL`) | `GET /wp-json/wp/v2/posts?search=<título>&per_page=10` + ficha `/pelicula/…` + `/protect/ver.php?i=<token>` del mismo origen (también decodificado en local si viene envuelto en `?s=`). Solo películas (`type === 'movie'`). | Películas 1080p y 4K UHD HDR Dual Latino/Inglés con verificación exacta de `imdb.com/title/tt…` cuando consta y cruce con AKA en español. Sin seeders inventados. |
| **HDRTorrent** (`hdrtorrents.net`; `HDRTORRENT_BASE_URL`) | `GET /index.php?busca=<título>` (`/?s=` devuelve la portada y no sirve) + hasta 4 fichas `/*-torrent-download/` en el mismo origen. | Películas y series en `Português Brasileiro` Dublado, Dual Áudio (PT-BR + Inglés) y Legendado (`[Sub Portuguese]`), con `Título Original`, `IMDb` y `magnet:?xt=urn:btih:…` (hex y Base32). Ignora enlaces `archive.org`/`.dlc` de entradas antiguas `arquivo-*`. Sin seeders. |
| **1TamilMV** (`www.1tamilmv.de`, espejo `.fr`; `TAMILMV_BASE_URL`) | `GET /search/api/search.php?q=<consulta>&page=1&per_page=40&sort=newest` + hasta 3 temas `/index.php?/forums/topic/<tid>-<slug>/`. | Filtra `starter_role` no nulo (aportes oficiales con torrent, descartando hilos de usuarios solo GDrive/online) y excluye tráilers/canciones; extrae magnets con bytes exactos en `xl=` y etiquetas `[Tamil]`/`[Hindi]`/`[English]`. Sin seeders. |
| **Torrenttip** (`torrenttip256.top`; `TORRENTTIP_BASE_URL`) | `GET /search?q=<consulta>&sort=time&page=1` + hasta 4 fichas `/t/<id>.html`. | Excluye entradas caducadas `[  ]` y categorías no audiovisuales; lee BTIH (`hash:`), nombre `.torrent` y `size:` en la ficha, etiquetando `[Korean]` / `[Sub Korean]`. Sin seeders. |
| **Bangumi.moe** (`bangumi.moe`; `BANGUMIMOE_BASE_URL`) | `POST /api/v2/torrent/search` (`{"query":…}`). Solo animación (`isAnimationMeta`). | JSON v2 con `infoHash`, `magnet`, `size`, `seeders` reales y matriz `content` de archivos, lo que permite fijar `fileIdx` y tamaño del capítulo dentro de packs de anime sin bajar el `.torrent`. |
| **AniLibria** (`aniliberty.top`; `ANILIBRIA_BASE_URL`) | `GET /api/v1/app/search/releases?query=<título>` + `/api/v1/anime/torrents/release/<id>`. Solo animación (`isAnimationMeta`). | API REST JSON v1 pública en ruso (`[Russian]`): verifica tipo (`MOVIE` vs serie), descarta adulto, comprueba el rango de episodios en `description` (`1-28`) y publica bytes exactos y `seeders` reales. |
| **AniBT** (`anibt.net`; `ANIBT_BASE_URL`) | `GET /rss/magnets.xml?q=<título>`. Solo animación (`isAnimationMeta`). | RSS en una sola petición con `<enclosure url="magnet:?…">`, `<infoHash>` y `<fileSize>` en bytes; descarta manga/música/stage y lotes sin `fileIdx`. Sin seeders. |
| **ShanaProject** (`www.shanaproject.com`; `SHANAPROJECT_BASE_URL`) | `GET /search/?title=<título>&subber=` + hasta 2 `.torrent` de `/download/<id>/`. Solo animación (`isAnimationMeta`). | Filtra bloques `div.release_block` con `animeReleaseMatches` antes de descargar el `.torrent`, calculando el `infoHash` SHA-1 real y `fileIdx`/`size` con `selectVideoFile`. Sin seeders. |

**Descartados en la ronda del 13 de diciembre de 2026 (con motivo comprobado):**
- **`glodls.to`**: el dominio redirige hoy a una web ajena (`giftygeeks.com`).
- **`ilcorsaronero.link`**, **`torrentbyte.cc`** y **`tomadivx.net`**: fallo de conexión en las sondas HTTPS.
- **`bitcq.com`**, **`magnetcatcat.com`** y **`clmclm.com`** (MagnetCat): responden HTTP 500 en las búsquedas.
- **`asnet.pw`** (AniSource): solo conectividad IPv6 y sin seeders reales.
- **`darkfox8.cc`** (World-torrent): bloquea IPs de servidor con `"Anonymous Proxy detected."`.
- **`cinecalidad.tel`**: oculta las descargas tras un modal generado solo por JavaScript en cliente.
- **`www1.infomaniakos.org`**: sus fichas renderizan shortcodes rotos `[wpfilebase tag=fileurl id=…]` en texto plano sin magnet ni `.torrent`.
- **`torrentdosfilmes1.site` / `torrentdosfilmes4.com`**: envuelven los magnets en un protector de clics publicitarios (`/gate/go/<token>`).
- **`ildragonero2.info`**, **`magnetz.eu`** y **`erai-raws.info`**: requieren cuenta/registro o `rssKey` privada.

### Revisión anti-protecciones y regla estricta sin addons anidados del 13 de diciembre de 2026 (`0.0.2`: -7 protegidos, +9 fuentes directas → 66 torrent / 70 fuentes)

A petición del usuario («revisa todos los proveedores y elimina lo que tienen muchas protecciones y añade mas proveedores», «y Youplex se queda» y «la regla estricta es no poner un addon dentro de nuestro addon»), se auditaron los proveedores frente a bloqueos reales de servidor/Beamup (Cloudflare 403/Turnstile, FlareSolverr, PoW, CAPTCHA, TLS roto y endpoints caídos) y se descartó cualquier proveedor que sea otro addon de Stremio (`/stream/{type}/{id}.json`):

- **7 retirados por protecciones o caída** (conservando sus IDs en `LEGACY_PROVIDERS` / `KNOWN_PROVIDERS` para no invalidar tokens guardados): `1337x` (Cloudflare 403/Turnstile permanente en fichas), `btdig` (CAPTCHA/anti-bot estricto en IPs de servidor), `bt52` (espejos `529075.xyz` caídos con HTTP 500), `dontorrent` (Cloudflare + reto PoW SHA-256 + rotación continua de dominios), `tamilmv` (Cloudflare Turnstile / `info_flaresolverr`), `rutrackerru` (TLS roto en puerto 443) y `torrentby` (bloqueo `info_flaresolverr` desde datacenter).
- **Regla estricta sin addons anidados:** se excluyen del conjunto activo los addons de Stremio de terceros (`peerflix.mov`, `stremthru`, `pipe`, `comet`, `torrentsdb`, `mediafusion`, `torrentio`, etc.); Magnetar consulta únicamente indexadores, APIs de búsqueda y trackers directos.
- **4 proveedores existentes endurecidos y Youplex verificado en vivo:** `youplex` (`youplex.cc/api/torrents`, `200 OK` JSON con 5 indexadores activos) se mantiene intacto; `rargb` actualizado a `/search/?search=...&category[]=movies|tv`, `hdrtorrent` con failover a `apachetorrents.com` y `redestorrents.com`, `torrent9` con espejo `torrent9.app` y `yggmy` con extracción de tamaño y seeders reales en `www.yggtorrent.rest`.
- **9 fuentes públicas directas limpias añadidas (0 protecciones anti-bot):** **SeaDex** (`seadex.moe` / `releases.moe`), **Zamunda.life** (`zamunda.life`), **FileMood** (`filemood.com`), **SkTorrent** (`sktorrent.eu`), **BT Directory** (`www.btmulu.cyou`/`.cfd`/`.help`/`.beauty`), **BigFANGroup** (`bigfangroup.org` / `www.freebfg.org`, `windows-1251`), **Comando Torrents** (`comando1.com` / `comando.la`), **BT之家 1LOU** (`www.1lou.me`/`.pro`/`.org`) y **NNM-Club** (`nnmclub.to`, `windows-1251` con `sds=4` anónimo y `.torrent` verificado).

### Excepción HLS autorizada: FanPelis (16 de diciembre de 2026)

A petición del usuario, se añadió FanPelis como **la única excepción** a la regla histórica de no anidar addons: `https://7e2a912be9c9-fanpelis-stremio.baby-beamup.club/manifest.json`. La comprobación en vivo del 16 de diciembre de 2026 confirmó que el manifiesto `com.fanpelis.stremio` v`0.14.2` declara el recurso `stream`, los tipos `movie`/`series` y los prefijos `tt`/`tmdb:`. Se consultaron rutas reales para película y episodio con ambos prefijos; la respuesta tenía la forma `{ "streams": [{ "name", "title", "url", "behaviorHints" }] }`, con URL `.m3u8`, `bingeGroup`, `notWebReady`, `videoSize` y `proxyHeaders.request`. Magnetar adapta `/stream/{type}/{id}.json`, acepta ambos prefijos para el HLS y, con `tmdb:`, no intenta proveedores torrent que requieren IMDb. Solo reexpone URLs HTTPS públicas `.m3u8`, limita/deduplica resultados, preserva los hints tipados y filtra las cabeceras sensibles; no cachea respuestas que contengan enlaces posiblemente temporales. La excepción se mantiene separada de los 70 proveedores directos de torrents/fuentes abiertas; todos los demás addons externos siguen excluidos. El configurador codifica `linkMode` (`both`, `torrents` o `hls`): el modo combinado es predeterminado, conserva los medios abiertos existentes y se usa también para tokens anteriores sin ese campo; `torrents` omite las fuentes HLS y de vídeo abierto; `hls` solo consulta FanPelis. No se exponen selectores de proveedores torrent individuales. La sonda confirma el contrato en ese momento, no disponibilidad sostenida ni reproducción de los streams; las pruebas automatizadas usan respuestas simuladas.

### Reintegración de 1337x y contrato opcional de TPB (18 de diciembre de 2026)

A petición del usuario se revisaron `hemantapkh/1337x` y `tpb-api/api`. El wrapper de 1337x utiliza `cloudscraper`, pero el adaptador del proyecto no lo copia: usa peticiones HTTPS directas a la búsqueda y a las fichas públicas, con hasta 12 detalles por consulta, validación de BTIH y saneado de trackers. La lectura puntual de la búsqueda y de una ficha pública el 18 de diciembre mostró esos campos; no garantiza disponibilidad sostenida ni evita bloqueos futuros. `X1337X_BASE_URL` permite indicar otro origen HTTPS.

`tpb-api/api` es un servidor Django de 2014 y su README apunta a `api3-tpb.rhcloud.com`, que no respondió en la comprobación. La dependencia `ThePirateBay==1.3.0` confirma las categorías `MOVIES=201` y `TV_SHOWS=205`, pero eso no valida un backend operativo. Por eso se implementó el contrato JSON como proveedor `tpb` **opcional**, activado sólo con `TPB_API_URL` HTTPS compatible. No se activa el endpoint antiguo ni se descargan `.torrent` sin un BTIH verificable. Las pruebas usan fixtures y no certifican un servicio en vivo.

TPB.run se añadió como adaptador HTML predeterminado separado: `GET /search?q=<texto>&cat=200` devolvió en una lectura puntual filas con categorías `category:200`/`category:208`, magnets y título en `dn`, aunque la celda Name aparecía vacía en la representación extraída. El parser admite también el marcado TPB clásico (`detLink` y `detDesc`), exige una tabla reconocible y distingue una búsqueda vacía de un interstitial o mantenimiento. No se siguen fichas ni se descargan `.torrent`. Varias sondas posteriores fallaron, por lo que no se afirma que `SxxEyy` sea incompatible ni que el sitio esté caído; `TPBRUN_BASE_URL` permite un override HTTPS y las pruebas con fixtures no certifican disponibilidad sostenida.

### Candidatos revisados y fusión opcional del 18 de diciembre de 2026

- **CPASBIEN**: el issue `guillian77/dl-hub#62` documenta `POST /` con `torrentSearch`, resultados `/detail/<id>`, tamaño, seeds e info-hash en `/get_torrents/<hash>`, y un rate limit HTTP 429. Es documentación de un tercero, no una sonda propia del endpoint. Se integró el adaptador `cpasbien` **opcional**, sin dominio público por defecto: requiere `CPASBIEN_BASE_URL` HTTPS, conserva BTIH/tamaño/seeds, valida título/año/episodio, limita redirecciones al mismo origen y aísla errores. Las pruebas herméticas están en `test/cpasbien.test.js`; no se certificó una instancia en vivo.
- **Torrent Indexer / BluDV**: `felipemarinho97/torrent-indexer` describe un indexador Go autoalojado con JSON/Torznab, pero no garantiza una instancia pública. Se añadió el ID Torznab opcional `torrentindexer` con `TORRENT_INDEXER_URL` y `TORRENT_INDEXER_API_KEY`, reutilizando el adaptador y sus pruebas; no se creó un segundo parser ni se declaró disponible una instancia.
- **Magnetissimo**: ya estaba registrado como Torznab opcional con `MAGNETISSIMO_URL`/`MAGNETISSIMO_API_KEY`. No se duplicó la integración.
- **Public Domain Torrents**: la portada y una ficha pública muestran películas y enlaces `.torrent`, pero el contrato de búsqueda/magnet no quedó verificado y los enlaces publicados usan otro host HTTP. No se activó como proveedor de streams; una etiqueta de dominio público tampoco certifica los derechos de cada elemento.
- **Blender Open Movies**: el catálogo de `studio.blender.org/films/` es una fuente curada de proyectos, no una API uniforme de búsqueda y reproducción. Ya figura como fuente de descubrimiento en `addon/open-cinema.js`; no se convirtió en un proveedor torrent ni se inventaron URLs de vídeo.
- **OxTorrent**: se mantiene fuera por dominios contradictorios y la retirada de su indexador de Jackett. No se integró basándose en plugins o anuncios de una supuesta dirección oficial.

Estas decisiones no certifican disponibilidad, reproducción ni ausencia de publicidad. Las fuentes autoalojadas requieren que el operador configure y valide su propia instancia; no se evaden desafíos anti-bot.

### Torrentio y Peerflix como fuentes directas (25 de diciembre de 2026)

A petición expresa del propietario del proyecto, que anula la «regla estricta sin addons anidados» de 13 de diciembre, se añadieron **Torrentio** (`https://torrentio.strem.fun`) y **Peerflix** (`https://peerflix.mov`) como fuentes torrent por defecto (registro en 74 fuentes directas: 70 adaptadores torrent + 4 abiertas). Ambas se consultan con `GET {base}/stream/{movie|series}/{imdb}[:temporada:episodio].json` mediante `addon/providers/stremio-addon.js`: solo se aceptan streams con `infoHash` de 40 caracteres, el nombre sale de `behaviorHints.filename` o de la primera línea del título, y el tamaño, los seeders y los trackers se leen de la ficha (`💾`, `👤`, `tracker:`). Cada origen puede cambiarse con `TORRENTIO_BASE_URL` o `PEERFLIX_BASE_URL` (solo HTTPS); no se aceptan rutas con consulta ni credenciales. Pasan por los mismos gates de ritmo, validación de título/año/episodio y caché que el resto de fuentes.

Limitación: en el entorno de desarrollo no hay acceso a estos dominios, así que **el contrato no se comprobó en vivo**; las pruebas usan respuestas simuladas. El origen de Peerflix (`peerflix.mov`) es el que figuraba en el repositorio antes de la regla y debe verificarse antes de confiar en él. Si uno no responde, el fallo queda aislado y se registra como cualquier otra fuente.

**Actualización del 25 de diciembre de 2026:** a petición del propietario se añadió también **TorrentsDB** (`https://torrentsdb.com`, manifiesto `com.torrentsdb.addon`, recurso `stream` para `movie`/`series` con IDs `tt`), mediante el mismo adaptador. Registro: 75 fuentes directas (71 adaptadores torrent + 4 abiertas). Configurable con `TORRENTSDB_BASE_URL`. Como con Torrentio y Peerflix, la respuesta se comprobó solo con la ruta `/stream/movie/tt0111161.json`; las pruebas automatizadas usan respuestas simuladas.

**Actualización del 25 de diciembre de 2026 (FreeClaw):** a petición del propietario se añadió **FreeClaw** (`https://freeclaw.duckbuck812.workers.dev`, manifiesto `org.freeclaw.stremio` v1.1.0, recurso `stream` para `movie`/`series` con IDs `tt`) mediante el mismo adaptador. Registro: 76 fuentes directas (72 adaptadores torrent + 4 abiertas). Configurable con `FREECLAW_BASE_URL`. Solo se usan los streams sin debrid; las claves de debrid de FreeClaw no se envían. Se comprobó solo `/stream/movie/tt0111161.json`; las pruebas automatizadas usan respuestas simuladas.

**Actualización del 25 de diciembre de 2026 (Magnetio):** a petición del propietario se añadió **Magnetio** (`https://magnetio.peterdsp.dev`, manifiesto `com.magnetio.addon` v1.2.0, recurso `stream` para `movie`/`series` con IDs `tt`) mediante el mismo adaptador. El origen por defecto conserva la configuración indicada en la ruta (`sort=qualityseeders|limit=10|prewarm=1|prewarmLimit=3|languages=es|subtitleLanguages=es`). Registro: 77 fuentes directas (73 adaptadores torrent + 4 abiertas). Configurable con `MAGNETIO_BASE_URL`. Los seeders se leen del icono `👥` y, si falta el tamaño en el título, de `behaviorHints.videoSize`. Se comprobó solo `/stream/movie/tt0111161.json`; las pruebas automatizadas usan respuestas simuladas.

### Comet, MediaFusion y LatinoBox como fuentes por defecto y diagnóstico de fuentes vacías (26 de diciembre de 2026)

> **Anulado parcialmente el mismo día (26-dic-2026):** con la fusión hecha (PR #107) y el propietario viendo que Peerflix devolvía 524, Torrentio casi nunca respondía desde runners de GitHub y Comet/MediaFusion solo dan potencia debrid, se decidió apagar los cuatro en el código en lugar de añadir variables al repositorio. Ver la sección final de hoy («Decisión del propietario: sin variables…»).

**Por qué no llegan torrents de estas fuentes (comprobado el 26-dic-2026):**

- **Peerflix (`peerflix.mov`) está caído**: el endpoint `/stream/{type}/{imdb}.json` devuelve HTTP 524 (timeout de origen de Cloudflare, ~30 s) desde el 23 de diciembre; el `/manifest.json` sigue dando 200 servido desde caché de Cloudflare. Reportado como incidencia en `kekazoh/peerflix-scraper` (issue #23, 25-dic-2026): probado desde tres redes distintas (España, Lisboa y un servidor en Madrid) con el mismo resultado. El aportador consulta solo `/stream`, así que hoy no aporta nada. Para omitirlo sin borrar la decisión del propietario, fijar la variable `PEERFLIX_BASE_URL=off`: la URL no es válida, la fuente queda como «inaplicable» y se omite sin gastar peticiones (mismo mecanismo para cualquier addon: `COMET_BASE_URL=off`, `TORRENTIO_BASE_URL=off`…). Cuando vuelva, se borra la variable.
- **Torrentio (`torrentio.strem.fun`) es inestable por diseño**: incidencias recurrentes de HTTP 502/Cloudflare («Host Error») documentadas en septiembre y diciembre de 2026 en Reddit (`r/StremioAddons`, `r/TorBoxApp`); a ratos deja de devolver streams sin previo aviso. Además, desde runners de GitHub (IPs de datacenter) los fallos son más frecuentes. No está roto el adaptador: es el servicio.
- **El filtro de idioma manda**: con `UMBRA_IDIOMAS=castellano,latino,espanol`, un release que no declara español (o que lo declara y no casa por episodio) se descarta en el ranking, aunque la fuente lo devuelva. Por eso el contador «respondieron vs fallaron» importa: `fuentes: 2 respondieron, 3 fallaron` es distinto de «0 respondieron».
- **El informe no decía quién fallaba**: hasta esta fecha `report.torrent` no incluía el detalle por fuente. Ahora el informe del aportador (`umbra-aportar-report.json`) incluye `report.torrent.fuentes` (fuentes de los elegidos), `report.torrent.fuentes_stats` (`{ succeeded, failed, byCode, skipped, fuentes }` con `fuente:CODIGO×n`), y el error `sin_fuente` detalla las 5 fuentes que más veces fallaron, p. ej. `peerflix:UPSTREAM_TIMEOUT×2, torrentio:UPSTREAM_UNAVAILABLE×1`. En el comentario del workflow aparece en la línea del título.
- **GitHub Actions y los bloqueos anti-bot**: varios indexadores (1337x, algunos espejos de Torrent Kitty) limitan o bloquean IPs de datacenter; nada que ajustar en el código. Conviene mirar `stats.byCode` del informe: `UPSTREAM_TIMEOUT`/`UPSTREAM_UNAVAILABLE` masivos apuntan a bloqueo; un `sin_fuente` con fuentes respondiendo apunta al filtro de idioma.

**LatinoBox (español latino y castellano, P2P sin cuenta)** (`https://latinobox.daleplay.biz`, `LATINOBOX_BASE_URL`): addon de Stremio enfocado en español latino y castellano («Modo Solo Latino», «Latino + Castellano» y «Modo Cascada»; filtros de calidad, anti-CAM y P2P sin registro). **Activo por defecto** desde el 26-dic-2026, a petición expresa del propietario, con el origen raíz consultando la ruta de stream estándar. Si el servicio exige otra ruta, se fija `LATINOBOX_BASE_URL` con la **URL de instalación** generada en el configurador (origen + ruta con la configuración, como Magnetio); `off` lo omite. La consulta es `GET {base}/stream/{movie|series}/{imdb}[:temporada:episodio].json` vía el adaptador `addon/providers/stremio-addon.js`; solo se aceptan streams con `infoHash` de 40 caracteres. **No se ha podido comprobar el contrato en vivo en este entorno** (sin acceso de red a ese dominio): las pruebas usan respuestas simuladas; la primera ejecución real hay que leerla con `fuentes_stats` antes de fiarse de ella. Cupo: 150 peticiones/h, `minIntervalMs` 1500 ms.

**Comet y MediaFusion** (26 de diciembre de 2026): a petición expresa del propietario, **Comet** (`https://comet.elfhosted.com`, `COMET_BASE_URL`, g0ldyy/comet) y **MediaFusion** (`https://mediafusion.elfhosted.com`, `MEDIAFUSION_BASE_URL`, mhdzumair/MediaFusion) se añaden como fuentes por defecto, con el mismo patrón que el resto de addons de Stremio del adaptador `addon/providers/stremio-addon.js`. Registro: 80 fuentes directas (76 adaptadores torrent + 4 abiertas). Advertencias, no promesas: las instancias públicas de ElfHosted son compartidas y rate-limited; la de Comet devuelve sobre todo streams **debrid** (sin clave de debrid pueden no llegar torrents utilizables por el aportador) y la de MediaFusion depende de la configuración del perfil (P2P según instancia). Ninguno ha sido verificado en vivo en este entorno; un fallo queda aislado como en las demás fuentes, y `COMET_BASE_URL=off` / `MEDIAFUSION_BASE_URL=off` los omite sin gastar peticiones. Si su instancia pública no sirve torrents, con una URL generada en su `/configure` (origen + ruta, como Magnetio) se les puede apuntar `*_BASE_URL` para un perfil con P2P activado. Además, `comet` se retira de `LEGACY_PROVIDERS` (ya no es un addon excluido, sino una fuente por defecto; sus IDs siguen en `KNOWN_PROVIDERS` vía el registro por defecto, así que ningún token guardado se invalida).

**Candidatos revisados y descartados en esta fecha:**

- **TorrentClaw** (`torrentclaw.com`): su API gratuita (`TORRENTCLAW_API_KEY`) es solo para uso personal y no comercial según sus términos: no sirve como fuente del bot (el aportador la usa únicamente para leer info-hashes, como ya hace RemuxDB).
- **Filtorrent**: fusiona Torrentio y TorrentsDB (ambos inestables hoy); además su configuración está pensada para debrid: no aporta nada nuevo.
- **Wolfmax4k**: no verificado en este entorno (sin acceso de red al dominio); no se integra a ciegas.
- **AIOStreams** (`aiostreams.elfhosted.com`), **StremThru Torz** (`stremthru.*`): meta-addons que envuelven otros scrapers; el mapeo de `/stream` depende de la configuración del usuario y los resultados combinan enlaces debrid sin `infoHash`, que el aportador no puede usar. No se integran.
- **LatinoBox** (`LATINOBOX_BASE_URL`), **Comet** (`COMET_BASE_URL`) y **MediaFusion** (`MEDIAFUSION_BASE_URL`): integrados como **fuentes por defecto** a petición del propietario (26-dic-2026); ver arriba y el README («80 fuentes directas»). Un valor `off` en cualquiera de las tres variables los omite.
### Decisión del propietario: sin variables del repositorio; los que no aportan, apagados en el código (26 de diciembre de 2026)

Tras el merge de PR #107 (informe con `fuentes_stats`), el propietario pidió que el repositorio funcionara **sin añadir variables**, fijando los valores directamente en el código. Decisión aplicada:

- **LATINOBOX_BASE_URL incorporada al código**: se verificó en vivo la URL pública «Modo P2P» del configurador (`https://latinobox.daleplay.biz/configure`, 26-dic-2026). El botón público «INSTALAR EN STREMIO (MODO P2P)» genera la URL `https://latinobox.daleplay.biz/c/<base64url>` con configuración `{"userKey":"usr_p2p_...","torboxApiKey":"","resolutions":["2160p","1080p","720p","480p"],"maxSizeGB":120,"allowCam":false,"onlyCached":false,"langMode":"cascade_latino"}`. El manifiesto (`id: org.latinobox.torbox`, v1.3.1, `resources:[stream]`, tipos `movie`/`series`, `idPrefixes tt/tmdb:/kitsu:`) carga y el endpoint `/stream/movie/tt0111161.json` devuelve streams reales con `infoHash` de 40 hex, `👤 n` (seeders), `💾 GB` (tamaño) y `Español Latino`/`Castellano` en `🌐`, así que el adaptador `addon/providers/stremio-addon.js` los convierte sin cambios. **Desde esta fecha, el origen por defecto de LatinoBox es esa URL de instalación** (no la raíz), así que el aportador lo usa sin poner `LATINOBOX_BASE_URL`. `off` lo omite; otra URL de instalación (otro idioma/config) se fija con `LATINOBOX_BASE_URL`. Si el servicio rota el `userKey` o cambia el formato, se actualiza la línea en `stremio-addon.js`.
- **Peerflix, Torrentio, Comet y MediaFusion: INACTIVOS por defecto en el código** (sin variables), decisión del propietario (26-dic-2026). Conservan su espec en `STREMIO_ADDON_PROVIDERS` con `defaultBase: ''`: sin peticiones, sin ruido en `fuentes_stats`, cero coste por título/episodio. Se reactivan fijando su `*_BASE_URL` HTTPS (origen + ruta, como Magnetio): `PEERFLIX_BASE_URL`, `TORRENTIO_BASE_URL`, `COMET_BASE_URL`, `MEDIAFUSION_BASE_URL`. `off` los omite igualmente. Sus IDs siguen en `LEGACY_PROVIDERS`/`KNOWN_PROVIDERS`, así que ningún token guardado se invalida.
- **Siguen activos por defecto**: TorrentsDB, FreeClaw, Magnetio, LatinoBox (verificado en vivo). Registro por defecto: **76 fuentes directas (72 adaptadores torrent + 4 abiertas)**.
- Los workflows `aportar-umbra` y `aportar-manual` ya pasan todas las variables de override (`LATINOBOX/ TORRENTIO/ PEERFLIX/ TORRENTSDB/ FREECLAW/ MAGNETIO/ COMET/MEDIAFUSION_BASE_URL`): fijar una variable del repositorio reactiva ese addon sin tocar el código; con nada configurado, las cuatro se desactivan solas.

**Aviso honesto**: la URL pública de LatinoBox no es un contrato eterno (es de terceros, soportada por su comunidad); la primera ejecución real debe leerse con `fuentes_stats`. Si `byCode` mostrara `UPSTREAM_TIMEOUT`/`RATE_LIMITED` masivos en `latinobox`, la salida limpia es poner `LATINOBOX_BASE_URL=off` en el repositorio o su propia URL de instalación (p. ej. "Latino + Castellano" con otra calidad), no tocar código.
