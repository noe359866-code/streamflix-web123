# Comprobaciones antes de publicar

## Estado actual — web-only y filtro strict (26 de diciembre de 2026)

La superficie pública actual es la portada `/`, las páginas `/legal`, `/terms`, `/privacy`, `/cookies` y `/dmca`, `/health`, `/api/status`, `/api/metrics` protegida y `/api/torrent-search[/titles]`. Las rutas de manifiesto, configurador, stream, catálogo, meta, las antiguas APIs públicas y `/donation` responden 404. `server.js` monta `addon/web-http.js`; `addon/legacy-http.js` y `addon/config.js` sólo permanecen como motor interno para búsqueda, pruebas y Umbra.

La interfaz Magnetar se reconstruyó con identidad oscura, logotipo RGBA transparente, fuentes visibles y filtro local por origen. Torrentio, FreeClaw, StremThru Torz y los demás adaptadores registrados se consultan como fuentes internas del servidor; no se acepta configuración de addons desde el navegador ni se reabren sus rutas públicas. No se muestran Discord, donaciones ni cripto. Los textos legales marcan como pendientes la razón social, jurisdicción, contacto y agente/correo DMCA hasta que el operador los confirme.

La búsqueda pública exige audio detectado `latino`, `castellano`, `espanol` o `spa`. Admite releases duales con español, rechaza inglés/otros idiomas sólo y `unknown`, y separa la caché con el marcador `spanish-strict`. Los parámetros de URL no pueden cambiar esa política. Umbra conserva sus opciones internas, incluido `unknown` explícito.

La versión pública se lee de `package.json` mediante `addon/web-version.js`; no se deriva del manifiesto interno. La verificación vigente se reproduce con:

```bash
npm test
node scripts/http-smoke.js
node scripts/beamup-check.js --offline
```

**Verificación de la integración StremThru Torz/DMCA y del diagnóstico Beamup (26 de diciembre de 2026):** `npm test` pasó **1535/1535**; el smoke HTTP y Beamup `--offline` fueron correctos; también pasaron la sintaxis JavaScript, JSON/YAML y `git diff --check`. Las nuevas regresiones comprueban `GIT_REV`, SHA corto/completo, misma versión con commit distinto y una instancia sin identidad. Son pruebas con upstreams simulados: la disponibilidad real de `stremthru.13377001.xyz` y el despliegue en producción siguen sin verificarse.

**Diagnóstico Beamup observado (26 de diciembre de 2026):** los runs 51930448097 y 51955620625 fallaron en el paso «Empujar a Beamup», no en las pruebas. La instancia pública respondía `/health` con `version: 0.0.11` y `/api/status` con `commit: null`, mientras su portada conservaba Ko-fi, donaciones y Discord retirados por el merge. Esto demuestra el punto ciego de comparar sólo la versión. La corrección de esta rama lee `GIT_REV`, publica `commit`/`revision` y hace que el reintento exija el SHA; **no está desplegada todavía** y no elimina el rechazo del hook, que debe revisarse en la infraestructura de Beamup con las líneas `remote:` del run.

El smoke usa HTTP real y upstreams simulados: español genérico/latino/castellano, release dual, rechazo de inglés/unknown, búsqueda Nombre/TMDb/IMDb, saneado de magnets, parámetros hostiles, páginas legales, rutas retiradas y resultados Torrentio/FreeClaw/Peerflix/StremThru Torz con atribución, `fileIdx` y fusión de orígenes, y el aviso DMCA de no almacenamiento multimedia. La suite parametrizada recorre todos los adaptadores anidados registrados. No afirma disponibilidad de fuentes externas ni un despliegue en vivo. Para una instancia desplegada se exige además `node scripts/beamup-check.js --strict https://TU-HOST`.

> **Historial:** las entradas siguientes conservan medidas y decisiones del antiguo addon interno. Describen el estado de esas fechas, no rutas públicas vigentes ni instrucciones de instalación. No uses sus cifras de pruebas, manifiestos, `/configure` o linter como contrato actual; consulta README, architecture, deploy y operations.

## Estado verificado — 20 de diciembre de 2026 (0.0.9)

- `npm test`: **1079/1079 pruebas aprobadas** tras la revisión de latencia y timeouts de la 0.0.9. Las cuatro regresiones nuevas de `test/request-optimizations.test.js` fallan sobre el archive `eb9f562` (0/4) y pasan sobre el cambio (4/4): timeout con servidor HTTP real, Nuvio/TMDb concurrentes, una sola descarga de Cinemeta y `close` normal de la petición.
- Reproducción antes/después con fuentes que no responden: en la base, 8 de 12 streams agotados terminaron sin cabeceras ni cuerpo y el cliente agotó su propia espera; con el envoltorio absoluto, 12 de 12 devolvieron `504 UPSTREAM_TIMEOUT` con JSON. Esto demuestra un mecanismo capaz de producir una respuesta vacía en el origen, no que explique todos los 520 del borde.
- `node scripts/benchmark-request-latency.mjs`: con respuestas simuladas de 60 ms, mediana del manifiesto **125,8 ms → 65,4 ms**; streams con ratings **2 → 1** consultas a Cinemeta. No son mediciones TTFB del addon público.
- Las sondas públicas anteriores a este cambio respondieron en `/health`, `/manifest.json`, catálogo y stream; **no reprodujeron el 520** ni aportaron `Ray ID`, hora/ruta del fallo o logs del proxy. No se afirma disponibilidad sostenida ni causa única. Después de desplegar hace falta comprobar `/health` en `0.0.9`, repetir las rutas del usuario y revisar `api.request_timeout` y los logs de Beamup.
- OpenPosterDB conserva su integración opt-in y sus limitaciones documentadas; este cambio sólo comparte la metadata Cinemeta ya utilizada por ratings y no activa imágenes ni agregadores nuevos.

## Estado verificado — 19 de diciembre de 2026

- `npm test`: **1016/1016 pruebas aprobadas** (944 tests de nivel superior; el resto son subtests anidados). La serie 0.0.6 añade `test/deploy-retry.test.js`: el script de versión en vivo distingue al día (0), atrasada (10) y sin dato (20) contra un servidor real, y los dos workflows de despliegue mantienen su contrato (verificación de la versión servida, corte sin reintentar tras un rechazo del hook, artefacto con la salida del push y reintento automático que no lanza nada si hay un despliegue en curso). La serie 0.0.5 aportó `test/release-005.test.js` (HSTS solo con TLS y producción, `Vary: Accept-Encoding`, contrato de `/health`).
- `node scripts/http-smoke.js`: correcto con upstreams simulados; cubre rutas HTTP, buscador web por Nombre/TMDb/IMDb, configurador sin selector de proveedores, manifiesto `0.0.5`, validación y CORS.
- `node scripts/beamup-check.js --offline`: correcto; versión sincronizada en `addon/config.js`, `package.json` y `package-lock.json`, healthcheck de arranque en `app.json` y `stremio-addon-linter` válido para el manifiesto local `0.0.5`. No se desplegó nada.
- Registro sin cambios: **68 adaptadores torrent + cuatro fuentes abiertas = 72 fuentes directas**. Esta sesión **no consultó sitios torrent en vivo**: el entorno de trabajo solo alcanza GitHub, npm y PyPI, así que no hay verificación nueva de dominios, contratos HTML ni disponibilidad sostenida.
- **Despliegue detenido desde el 18-12-2026 05:25 UTC.** El contenedor en línea arrancó entonces (`startedAt` de `/api/status`) y desde ese momento cinco pushes a Beamup fallaron en su paso final (registry / sincronización del swarm) tras construir la imagen: 18-12 03:38, 19-12 00:55, 02:47, 03:36 y 03:46 UTC. La instancia sigue en `0.0.4` mientras `main` publica `0.0.6`. Comprobado en vivo: `node scripts/beamup-live-version.js` informa `behind=sí`. El fallo es de la infraestructura de Beamup, no del repositorio (véase Stremio/stremio-beamup#132); desde la 0.0.6 el reintento es automático cada 30 minutos.

## Historial — 18 de diciembre de 2026

- `npm test`: **1008/1008 pruebas aprobadas** el 18 de diciembre de 2026 (937 tests de nivel superior; 1008 contando los anidados). Incluyen los adaptadores 1337x, TPB.run, TPB y CPASBIEN opcionales, Torrent Indexer Torznab, sus parsers, validación de título/año/episodio, BTIH, trackers saneados, categorías ajenas, redirecciones y activación condicional. Las regresiones de proveedores españoles cubren homónimos numerados, audio no declarado/VOSE y alternativas Torrent tras fallos de descarga.
- `node scripts/http-smoke.js`: correcto con upstreams simulados; la respuesta web incluye los fixtures de 1337x y TPB.run y comprueba rutas HTTP, configuración, manifiesto, validación y CORS. La sondeo Node real de TPB.run quedó limitado por `ECONNRESET`; no se afirma disponibilidad en vivo.
- `node scripts/beamup-check.js --offline`: correcto; no se desplegó ni se comprobó un backend TPB real en vivo.
- Registro actual: **68 adaptadores torrent + cuatro fuentes abiertas = 72 fuentes directas**. 1337x y TPB.run están predeterminados; TPB API, CPASBIEN y Torrent Indexer sólo se activan con sus variables HTTPS/Torznab válidas. Las pruebas no demuestran disponibilidad sostenida de los sitios ni reproducción de terceros.

## Historial — 10 de diciembre de 2026

- `npm test`: **682/682 pruebas aprobadas** tras integrar los adaptadores 1337x y BTDig; el total incluye pruebas anidadas de los contratos de las 46 fuentes torrent.
- `node scripts/http-smoke.js`: correcto; comprueba rutas HTTP, configuración sin selector de proveedores, manifiesto, validación y CORS.
- Los nuevos parsers/consultas usan fixtures HTML simulados en `test/extra-indexers.test.js`. Cubren hashes, filtros, límite de fichas de 1337x y detección de desafíos; no demuestran disponibilidad en vivo.
- La sonda pública más reciente observó HTTP 403 de Cloudflare en 1337x y una página de posible desafío sin hashes en BTDig. No se evaden esos bloqueos ni se cuentan como respuestas vacías válidas; los errores quedan aislados de las demás fuentes. Ver [provider-history.md](provider-history.md).
- El registro predeterminado contiene **54 adaptadores torrent** y cuatro fuentes abiertas (**58 en total**), tras sumar DMHY, Torrentsome y 52BT el 10-12-2026, Trove Search el 11-12-2026 y Kickass, BTSOW, Torrent Kitty y Mikan el 12-12-2026; Torznab sigue siendo opcional. Las integraciones IDS y sus límites permanecen documentados en [debrid.md](debrid.md). Las cifras de pruebas de cada fecha se conservan como historial; el estado vigente se comprueba con `npm test` y `docs-accuracy.test.js`.
- **Título en español (22-12-2026):** IMDb responde `202` sin títulos a los servidores (visto desde GitHub Actions). `loadTitleCandidates` recurre entonces a Wikidata (título original y etiquetas `es`, `es-419` y `es-mx`; sin alias). Con las webs españolas activas, `sources.js` busca además en Knaben con ese título; es un extra que no cuenta como fuente ni como fallo.
- **Packs de temporada en español (22-12-2026):** muchas series dobladas solo existen como «Los Simpson Español latino temporadas 1-10», que ningún índice devuelve al pedir un episodio. `packs.js` busca «Título temporada» en Knaben, lee la lista de archivos en itorrents.net y apunta al vídeo exacto (`fileIdx`); si el episodio no se identifica, el pack no se ofrece. Esa caché tarda unos 11 s por torrent, y el doble con dos a la vez: se leen de uno en uno en segundo plano, el buscador espera 5,5 s como mucho y una respuesta con packs a medio leer no se guarda en caché. Se necesitan `knaben` y alguna web española activos.
- **Validación por episodio (22-12-2026):** srrDB y xREL responden por serie. `sources.js` descarta los nombres de otros episodios antes de marcar un release como verificado: pedir el 10x05 de *Los Simpson* devolvía la temporada 38.
- **Buscador de `/` por Nombre / ID TMDb / ID IMDb (10-12-2026):** `addon/web-torrents.js` expone `GET /api/torrent-search` y `GET /api/torrent-search/titles` (rate limit `stream` y `catalog`). Resuelve por Cinemeta y, solo con credencial de servidor (`TMDB_READ_ACCESS_TOKEN`/`TMDB_ACCESS_TOKEN`/`TMDB_API_KEY`), TMDb `append_to_response=external_ids`; nunca devuelve claves ni acepta `debrid`, `providers` o `token` por query. Los homónimos exactos devuelven `status: "choose"` sin gastar fuentes torrent; IDs contradictorios devuelven `409`. Solo consulta proveedores torrent con `serverConfig` y `debrid: []`, reutilizando `selectStreams` mediante un colector opcional (`diagnostics.webItems`) que no altera la salida de Stremio: el magnet se reconstruye con trackers públicos saneados y `seeders` sin dato queda `null` (jamás `0` ni `1` inventados). Respuestas degradadas van con `no-store` y no entran en `streamResponseCache`; si ninguna fuente respondió y no hay resultados, distingue `503` de vacío real (`200` por 60 s). La UI (`public/js/torrent-search.js`, `public/css/torrent-search.css`, sin scripts inline) renderiza con `textContent`, cancela búsquedas/sugerencias obsoletas, limpia los IDs autorrellenados si se edita el título y filtra en local sin repetir consultas. Cobertura hermética en `test/web-torrent-search.test.js`, `test/torrent-search-ui.test.js` y `scripts/http-smoke.js`.
- **Plazo por salto en `addon/request.js` (10-12-2026):** `Math.floor(remaining)` podía hacer vencer `AbortSignal.timeout(hopTimeout)` un milisegundo antes que `withDeadline`, propagando un `DOMException` `TimeoutError` (`code: 23`) bajo carga. `fetchUpstream` traduce ese vencimiento a `AddonError('UPSTREAM_TIMEOUT', …, 504)` sin ocultar `AddonError` previos (`INVALID_RESPONSE`) y conservando `AbortError` cuando cancela el cliente; `withDeadline` normaliza igualmente un padre abortado con `TimeoutError`. Regresión fijada en `test/upstream-transport.test.js`.

## Qué garantiza el código y qué no

- Se validan las URLs, los IDs y la configuración; se gestionan cancelación, errores, tiempos de espera y navegación.
- Un catálogo contiene metadatos, no garantiza derechos de acceso ni disponibilidad del vídeo.
- Un HTTP 200, una cabecera que permite iframes o el evento `load` del marco no verifican reproducción, audio, calidad ni publicidad.
- Las pruebas automáticas locales utilizan respuestas controladas. No son una auditoría en vivo de proveedores ni una prueba de capacidad de producción.
- El historial guarda títulos abiertos, no minutos de reproducción: un iframe de otro origen no permite leer el progreso sin una API documentada y validada del proveedor.

## Recorrido crítico

Antes de añadir funciones o fuentes, comprobar:

1. Buscar una película y una serie por nombre, TMDb e IMDb; resolver homónimos y comprobar temporada/episodio.
2. Comprobar que Torrentio, FreeClaw y otras fuentes muestran su origen y que el filtro local por fuente no genera otra petición.
3. Verificar español genérico/latino/castellano y releases duales; inglés, otros idiomas y `unknown` deben quedar fuera.
4. Simular una fuente caída y otra válida: debe existir diagnóstico parcial honesto, sin inventar resultados ni cachear la respuesta degradada.
5. Hacer una búsqueda sin coincidencias y otra sin conexión: deben mostrar estados distintos y permitir reintentar.
6. Abrir las cinco páginas legales desde el pie, comprobar sus anclas y confirmar que `/donation` y las rutas addon responden 404.
7. Comprobar que un clic en el buscador no inicia música; el audio sólo debe sonar con su control y cada carga comienza sin reproducción.
8. Revisar anchos de 320, 390, 768 y 1440 px, teclado, foco visible y movimiento reducido, sin desbordamiento horizontal.

## Proveedores y producción

- Revisar manualmente los proveedores permitidos con contenido autorizado, incluyendo película/serie, idioma anunciado, publicidad, restricciones de región y comportamiento del sandbox. Registrar fecha y contexto; no convertir una comprobación puntual en garantía permanente.
- Mantener una vía explícita para abrir un proveedor fuera cuando el sandbox impida funciones necesarias. No relajar el aislamiento global ni permitir redirecciones de la página principal para solucionar un solo proveedor.
- Revisar permisos, derechos y términos de las fuentes y del alojamiento. La compatibilidad técnica con un despliegue no implica que su política de uso lo permita.
- Medir latencia y errores en staging con carga representativa antes de afirmar una capacidad concreta. La caché en memoria es por proceso; para muchas búsquedas diferentes considerar caché compartida y límites globales solo después de medir.
- Nunca registrar tokens, claves de API ni URLs privadas completas en diagnósticos compartidos.
- Servicios debrid (cuenta del propio usuario): comprobar que la clave nunca aparece en streams, diagnósticos ni logs; que sin cuenta configurada el comportamiento es idéntico a antes; que un servicio caído o lento degrada a los torrents sin romper la respuesta; y que los servicios sin sonda previa solo consumen cuota de nube cuando el usuario acepta esa mejora. Put.io, Seedr y PikPak son experimentales y no están verificados en vivo. Detalle en [debrid.md](debrid.md).


## Revisión local del 8 de diciembre de 2026

- `npm ci --ignore-scripts --no-audit --no-fund` y `npm test`: 201 pruebas aprobadas, sin fallos ni omisiones.
- `node scripts/http-smoke.js`: rutas HTTP, manifiesto, configuración, validación y CORS comprobados con fuentes simuladas.
- Chromium con respuestas controladas a 320, 390, 768 y 1440 px: búsqueda → ficha → reproductor, cambio y recarga de servidor, preferencias, episodios manuales y reintento; sin desbordamiento horizontal ni errores de JavaScript en esos recorridos.
- No se verificó reproducción real de terceros, un teléfono físico, concurrencia de producción ni cumplimiento de condiciones de alojamiento. La comprobación visual tampoco demuestra disponibilidad de los proveedores.


## Revisión posterior de peticiones torrent — 8 de diciembre de 2026

- Auditoría de los adaptadores torrent (42 en esa fecha + AcgnX + Frozen-Layer + 1337x + BTDig; hoy 54 con DMHY + Torrentsome + 52BT + Trove Search + Kickass + BTSOW + Torrent Kitty + Mikan) y Torznab opcional: [informe por fuente](torrent-provider-audit.md).
- Tras los arreglos: **269/269 pruebas aprobadas** en esa fecha; la revisión anterior a 1337x/BTDig documentó 660/660. El resultado actualizado tras estos cambios es **682/682**, con HTTP smoke correcto (ver estado verificado arriba). La suite incluye contratos de petición, HTTP 503/429, respuestas malformadas, selección de archivos, colas cancelables, cuerpos acotados y destinos/DNS/redirecciones.
- El smoke del transporte nativo contra un host de desarrollo permitido pasó usando la CA del sistema del sandbox; no se desactivó la verificación TLS.
- No se consultaron las webs torrent en vivo ni se repitió una prueba visual Chromium para estos cambios de backend. La comprobación visual de la revisión anterior sigue siendo solo una prueba con respuestas controladas.
- Pendientes destacados: HTTP legado de RuTracker.ru, contratos/HTML actuales, semántica audio/subtítulo de anime y carga multiinstancia. El workflow de auditoría externa es manual y advierte que puede leer metadatos `.torrent`, nunca vídeo.

## Fiabilidad del protocolo de addons

- Si una fuente falla y ninguna devuelve streams, pero otra respondió sin resultados, el addon conserva `200` con `{ streams: [] }` para los clientes y marca la respuesta `no-store`. Un vacío sin fallos sigue usando la caché corta. El cliente puede aplicar su propia caché independientemente.
- Las respuestas idénticas en curso comparten trabajo por instancia: la desconexión de quien inició la búsqueda no cancela a los demás. El trabajo compartido tiene su propio límite de 30 segundos y límites por fuente; puede continuar brevemente aunque todos los clientes se desconecten.
- Los resultados ambiguos con varias etiquetas de episodio se rechazan; entre duplicados de una serie se prefiere un `fileIdx` confirmado por el adaptador. Esto no verifica la disponibilidad, el contenido o la reproducción del archivo.
- Las pruebas verifican el contrato HTTP del addon y usan respuestas controladas. No equivalen a pruebas en Stremio, AIOStreams, Nuvio, SkyStream o WuPlay reales; cada cliente puede interpretar el protocolo y los errores de forma distinta.

## Idiomas

Los filtros y etiquetas de audio emplean la misma detección, excluyen el título de la obra y procesan por separado el nombre y el campo de idioma del proveedor. Un bloque identificado solo como subtítulos no se considera audio. AniRena, ACG.RIP, AcgnX y AnimeGarden no infieren idiomas por ser anime ni por etiquetas de subtítulos: sin audio declarado se usa `unknown`. Los títulos y metadatos siguen siendo heurísticos y algunos proveedores pueden etiquetar mal o ambiguamente; no se inspeccionan las pistas reales y `unknown` puede ocultarse si el usuario no lo selecciona.

## Revisión de documentación — 10 de diciembre de 2026

- Se corrigió el README y la arquitectura, que describían una SPA de catálogo
  (`public/js/app.js`, `views/`, `router.js`, reproductor de iframes,
  favoritos, servidores personalizados) **que no existe en este árbol**. El
  frontend real en esa revisión era `index.html` (buscador de torrents + contador
  en línea) y `addon.html` (configurador), con los scripts de `public/js/`. Esas
  superficies históricas no describen el contrato web-only vigente.
- En esa revisión de documentación se registraron 643 pruebas; la cifra quedó
  superada por las ampliaciones posteriores. El resultado verificado más reciente
  está al inicio de este documento.
- `test/docs-accuracy.test.js` impide volver atrás: falla si la documentación
  cita módulos inexistentes, si un enlace relativo se rompe o si el número de
  fuentes o la versión del manifiesto dejan de coincidir con el código.

## Despliegue y rollback — 10 de diciembre de 2026

- **Comprobado en seco**: `node scripts/beamup-check.js` valida las condiciones
  de Beamup (buildpack sin `Dockerfile` en la raíz, `Procfile`, `PORT` y
  `0.0.0.0`) y, con URL, el manifiesto en vivo, su cacheabilidad estimada según
  las cabeceras y el fallback de la plantilla, el logo absoluto HTTPS y
  `stremio-addon-linter`. Es el mismo script que ejecuta el workflow.
- **No comprobado**: un despliegue real en `baby-beamup.club` desde esta
  sesión (requiere un token de la cuenta; ver `docs/beamup-actions.md`), ni el
  comportamiento del proxy con `TRUSTED_PROXY_CIDRS`, porque el rango interno
  del proxy de Beamup sólo se conoce desde dentro.
- **Rollback**: Beamup publica siempre `master`. Para volver a un commit
  anterior, `git push --force beamup <commit>:master` (o *Re-run* de un run
  verde del workflow, que reutiliza el mismo comando). El nginx puede seguir
  sirviendo una respuesta previamente cacheable según su TTL; el fallback de la
  plantilla es 2 h, pero `Cache-Control`/`X-Accel-Expires` pueden acortarlo.
- **Ventana de caché**: la plantilla declara `200/302` durante 2 h como valor
  por defecto, pero respeta `Cache-Control` y `X-Accel-Expires`; no se ha
  consultado el nginx efectivo. Un manifiesto degradado con `no-store` y
  `X-Accel-Expires: 0` no debe cachearse; los `503` no entran en la regla
  `200/302`. `proxy_cache_use_stale` puede servir una respuesta anteriormente
  cacheada durante un fallo del origen.

## Rate limiting, monitorización y auditoría externa

- El límite de entrada ya no es un único contador 80/10s por proceso: hay límites por categoría (`stream` 30/min, catálogo 120/min, global 240/min, métricas 30/min, estáticos locales 600/min) con ventana deslizante, agrupación IPv6 por `/64`, `Retry-After` calculado y cabeceras `RateLimit-*`. `/health` queda exento para el sondeo externo.
- Protección distribuida: con `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` (o `KV_REST_API_*`) los contadores viven en Redis y se comparten entre instancias; sin esas variables el límite sigue siendo por instancia. Si Redis falla, se degrada al límite local y se audita (`rate_limit.store_error`), en vez de tumbar el servicio.
- Monitorización/auditoría: `/health` anuncia el modo (`memory`/`distributed`), `/api/metrics` solo existe con `METRICS_TOKEN` y exige Bearer, y los rechazos 429 y accesos no autorizados a métricas emiten eventos JSON por stdout con la IP hasheada. Detalle operativo en [operations.md](operations.md).
- Sigue pendiente y no debe darse por hecho: configurar el Redis real en producción, una prueba de carga multiinstancia en staging (las pruebas automáticas usan almacenes simulados, no un Redis en vivo) y agregar métricas entre instancias si se necesitan totales globales.

## Revisión de documentación y debrid — 8 de diciembre de 2026

- Revisión cruzada de README y `docs/` contra el código: conteos (42 proveedores de torrents + 4 fuentes no torrent = 46 en esa fecha; 31 idiomas; 249 regiones; 17 estilos), límites de rate limiting, plazos (12 s por adaptador, 8,5 s metadatos, 15 s mejora debrid, 30 s tarea compartida) y árbol de estructura actualizados.
- `npm test`: **336/336 pruebas aprobadas** (incluye `test/debrid.test.js`, `test/rate-limit.test.js` y la UI de `/configure` con jsdom). `node scripts/http-smoke.js`: correcto.
- Correcciones de comportamiento para que la documentación fuera exacta: Put.io ya no resuelve un archivo ajeno de la cuenta cuando ni el hash ni el tamaño coinciden con el torrent buscado (antes podía anteponer el archivo más grande de la cuenta), y cualquier URL de descarga que contenga literalmente la clave configurada se descarta antes de llegar al cliente; regresiones añadidas en `test/debrid.test.js`.
- Endurecimiento de seguridad de debrid y del usuario («superseguridad»): validación estricta de credenciales en un solo punto (`isValidDebridCredential`: sin espacios ni controles; Seedr/PikPak con `usuario:contraseña`) aplicada al parsear el token y en la propia mejora, límite de 30 mejoras/minuto por credencial (índice SHA-256, `RATE_LIMITED` en diagnósticos), respuestas `/stream` con debrid en `no-store` con clave de caché hasheada, y `/configure` sin analíticas de terceros, `referrer=no-referrer` y limpieza del token de la URL tras restaurar claves debrid. Detalle en [debrid.md](debrid.md).
- Sin verificación en vivo: ningún servicio debrid se probó con una cuenta real (sin credenciales en el entorno), y el Redis distribuido sigue probado solo con almacenes simulados. Los adaptadores Debrid-Link, OffCloud, EasyDebrid, Debrider y Torrin carecen aún de flujo simulado dedicado.

## AcgnX: fuente nueva y revisión del 9 de diciembre de 2026

- **AcgnX (`acgnx.se`) queda integrado** como 43.º adaptador torrent (47 fuentes con Archive, LOC, NASA y Europeana). Se comprobó en vivo el 9-12-2026 que `rss.xml` sin parámetros es solo una lista de novedades, mientras que `rss.xml?keyword=Reincarnated%20as%20a%20Sword` devuelve los items de ese título con categoría (`NyaaAnime`, `NyaaLive`, `NyaaBook`, `NyaaMusic`), tamaño, grupo y magnet con BTIH ya calculado. `sort_id` no cambia el contenido del feed, así que el filtro de categoría se aplica en el parser.
- **Qué no se hace:** no se leen fichas ni se descargan `.torrent` (el magnet ya viene en la `<description>`), no se inventan seeders ni tamaño ausentes y no se ofrecen libros, música, software, imágenes ni categorías de adultos (lista blanca `NyaaAnime`/`NyaaLive`). Al no existir lista de archivos, estos resultados no se marcan como verificados: siguen sujetos al filtro estricto de título, temporada y episodio, y en películas se descarta la numeración suelta de episodio.
- `npm test`: **324/324 pruebas aprobadas** (incluye `test/acgnx.test.js` con el feed real recortado, filtro de categorías, tamaño con barras en el título y descarte de episodios vecinos). `node scripts/http-smoke.js` sigue sin exponer proveedores en `/configure`.
- **Límite abierto:** el RSS no informa seeders, así que al ordenar por seeders estos resultados quedan detrás de las fuentes que sí los publican; y su búsqueda es por texto, no por ID de IMDb/TMDb.

## Frozen-Layer: fuente nueva y revisión del 10 de diciembre de 2026

- **Frozen-Layer (`frozen-layer.com`) queda integrado** como 44.º adaptador torrent (48 fuentes con Archive, LOC, NASA y Europeana), restringido a fichas que Cinemeta marca como `Animation`/`Anime`. Es un índice español de anime con subtítulos en español, activo desde 2002 y sin registro para descargar.
- **Su RSS se descartó:** `descargas/feed` es un RSS 2.0 correcto pero solo publica novedades con `title`, `link` y `description`; no trae magnet, `infoHash`, tamaño, `<enclosure>` ni parámetro de búsqueda, así que no puede producir un solo stream. Es el mismo motivo por el que se rechazaron los feeds rusos (ver [provider-history.md](provider-history.md)).
- **Lo que sí se usa:** la tabla del buscador (`/buscar/descargas/anime/<texto>?search=Buscar`) publica en cada fila el magnet (btih en **base32**, que `hashOf` convierte a hex), el `.torrent`, título, fansub, fecha, tamaño y pares reales. Una sola petición por consulta, sin fichas y sin tocar los enlaces de descarga directa (que no tienen torrent).
- **Packs:** casi todo el catálogo son packs («Episodio 1 al 26»). Un pack solo se ofrece si su `.torrent` (máximo 3 por consulta, lector bencode propio) contiene el archivo del episodio pedido; entonces se asigna `fileIdx` y el tamaño real del capítulo. Si el archivo no aparece, no hay stream: no se adivina.
- **Emparejamiento estricto:** se compara la cabecera del título token a token, así que `Naruto Shippuuden` no responde como episodio de `Naruto`, y las fichas de película se descartan en series. La web titula en romaji: si el título de Stremio está en inglés y no coincide, no habrá resultados. No se inventan seeders (`???` se queda sin `👤`), el audio se anuncia como japonés (fansubs subtitulados) y la resolución, cuando aparece, se toma del nombre real del archivo.
- `npm test`: **660/660 pruebas aprobadas**, incluidas `test/frozenlayer.test.js` (tabla real recortada, base32, `???`, packs con y sin archivo del episodio, ficha de película descartada en series y página de error que no pasa por búsqueda vacía) y los contratos de petición de los 44 adaptadores. `node scripts/http-smoke.js` sigue sin exponer proveedores en `/configure`.
- **Límite abierto:** el dominio no es alcanzable desde este entorno de trabajo (el TLS se corta), así que la estructura de la tabla se validó leyendo la web servida, no con el `fetcher` del addon; falta confirmar el contrato en el despliegue. Tampoco se publican seeders en todas las filas ni hay API por ID de IMDb/TMDb.
