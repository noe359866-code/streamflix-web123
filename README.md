# Torrent Pro

Aplicación web Node.js sin build de navegador: **buscador público de torrents con ficha tipo Netflix (TMDb/OpenPosterDB) y filtros opcionales**, con una interfaz completa en español, hero cinematográfico con backdrops reales y filas de catálogo. Se publica en **Cloudflare Workers** (Worker + Workers Assets). No publica un addon de Stremio. La versión pública la fija [`package.json`](package.json) y se expone mediante `addon/web-version.js`.

## Alcance real del repositorio web

La portada `/` permite buscar por **nombre**, **ID TMDb** o **ID IMDb**, elegir película/serie y, en series, temporada y episodio. El autocompletado usa `/api/torrent-search/titles`; los resultados se pueden acotar por texto, calidad e idioma (opcionalmente en la URL con `languages`/`qualities`). La ficha de la obra muestra póster, fondo y descripción tipo Netflix (OpenPosterDB con clave pública, TMDb con credencial de servidor) y la lista de torrents muestra cada enlace magnético e info hash al tocar el resultado. La interfaz Torrent Pro usa el sistema visual **Crimson** (ver [Sistema visual](#sistema-visual)), logotipo PNG transparente y un pie común con `/legal`, `/terms`, `/privacy`, `/cookies` y `/dmca`. No muestra Discord, donaciones ni donaciones con cripto.

La interfaz incluye portada, catálogos de películas y series, buscador universal, fichas limpias, preguntas frecuentes y páginas de categorías. **No incluye la SPA de catálogo histórica ni un reproductor de iframes o catálogos simulados**: los títulos de películas y series proceden de TMDb. Juegos, música, audio y libros tienen búsquedas explícitas de metadatos y portadas en Steam, Apple iTunes y Open Library, con enlaces a las fuentes externas y sin mezclarlos con torrents. Tampoco se exponen manifiesto de Stremio, instalación, configurador, catálogos internos, fichas `meta`, recursos `stream` ni las antiguas APIs de plataforma/bot/Cinemeta. Esas rutas responden **404**. Los módulos internos del motor, proveedores y configuración se conservan porque los necesita la búsqueda, las pruebas y las herramientas automatizadas de **Umbra**; conservarlos no vuelve a publicar sus rutas.

## Sistema visual

La web usa una única identidad, **Crimson**: tinta casi negra, marca carmesí con acento coral cálido y superficies de cristal. El logotipo PNG se conserva tal cual. No hay build de CSS ni dependencias de diseño: todo son hojas estáticas servidas por el Worker.

- **Tokens** (`public/css/site.css`): tinta `#08090c`, superficies de cristal `#0f1217`, línea de 1 px rosada translúcida, acento `--accent` carmesí `#ff2442`, secundario coral `#ff8a5c`, `--gradient` de marca para textos y filos, y `--gradient-action` —rojo profundo `#d0092b → #8a0019`— para botones y pestañas activas, de modo que el texto blanco mantiene contraste AA (5.6:1). Texto tenue `--faint` a 5.65:1 sobre el fondo y tipografía Inter variable con escala fluida `clamp()`.
- **Escala y profundidad**: la misma hoja publica `--space-1…9` (base 4 px), `--radius-xs…lg`, tres elevaciones (`--shadow-1/2/3`), tres superficies translúcidas (`--surface-1/2/3`), duraciones `--dur-1…4` con una única curva `--ease`, el anillo de foco `--ring` y las capas `--z-header`/`--z-nav`. Las capas de pantalla reutilizan esos tokens en lugar de repetir números: cualquier ajuste de ritmo o altura se hace en un sitio.
- **Hero de cristal**: en Inicio el escenario es una tarjeta redondeada separada del borde, y la ficha (badges, logo, sinopsis y acciones) vive en un **panel de cristal** con desenfoque de 24 px, filo luminoso y un hilo carmesí en el borde superior; el velo del backdrop baja lo justo para que el arte se vea a través. En el teléfono la tarjeta se pega a los bordes y el panel se aprieta.
- **Textura de fondo**: las auras carmesí/coral del `body` llevan encima un **grano de película** SVG (opacidad ~5 %) que quita el aspecto plano del degradado, y una segunda capa muy lenta (`tp-drift`, 48 s) que la hace respirar. Ambas son decorativas, no capturan clics y se detienen con movimiento reducido.
- **Capas**: `site.css` (tokens, base, cabecera, barra móvil y pie), `torrent-search.css` (panel, ficha y resultados), `catalog.css` (hero y tarjetas), `combined.css` (solo portada), `experience.css` (cabeceras interiores, catálogo, ayudas y FAQ), `detail.css` (fichas), `search-ui.css` (alineación de la tabla de resultados), `catalog-pages.css` (categorías y personas) y `legal.css` (documentos). Las rutas legales cargan únicamente `site.css` + `legal.css`.
- **Portada**: escaparate en orden editorial —**Tendencias**, **Películas populares**, **Series populares**, **Anime**, **Próximos estrenos**, **En cines ahora**, **Series al día** (con el último episodio emitido, `T2 E3` y su fecha, enlazado a ese episodio), **Aclamadas**, **Top 10**, plataformas y los estantes por proveedor— y cada fila lleva su recuento y un **Ver todo** hacia el catálogo que le corresponde (`/catalog`, `/movies`, `/tv`, `/anime`). Hero a sangre completa con backdrop real de TMDb y respaldo editorial con `/images/studio-backdrop.jpg`; en Inicio la cabecera flota sobre el hero y las filas aparecen solo cuando la API devuelve tarjetas. Sin credencial de TMDb la página va del hero al buscador, sin estantes vacíos. Las tarjetas anchas muestran su acción (**Ver ficha y torrents**) sin esperar al puntero, y en pantallas táctiles el **Ver todo** crece a 40 px de alto.
- **Interiores**: cabecera fija en flujo, migas, pestañas de categoría, tarjetas de póster 2:3 y panorámicas 16:9, ficha con póster, datos de TMDb, reparto y recomendaciones 16:9.
- **Tabla de resultados**: una sola superficie con filas separadas por líneas de 1 px y cabecera de siete columnas (nombre, tamaño, seeders, leechers, fuente, edad y acciones). Las columnas de título, tamaño, seeders y edad **ordenan al pulsarlas** (flecha y estado anunciado en la etiqueta) sobre el mismo desplegable de orden, sin repetir la consulta; seeders y leechers se pintan como **píldoras con flecha**, y un dato ausente se marca como tal sin disfrazarse de cero. Cada fila ofrece copiar el magnet (icono) y descargar (botón principal), y el pie reúne filas por página y el rango visible dentro de la misma superficie.
- **Ficha de la obra**: escenario a sangre con el **fondo de TMDb** y el **póster de OpenPosterDB** adelantado en **3D** —perspectiva propia, inclinación base, sombra de contacto, reflejo y un `tp-float` de 9 s—. El paralaje sigue al puntero (±4° vertical, ±8° horizontal, un `requestAnimationFrame` por gesto) y sólo se activa con ratón fino y sin movimiento reducido; en táctil queda la inclinación fija. La ficha corta ocupa el lado izquierdo: logo del título (el `h2` pasa a lectores de pantalla), tagline, línea de datos en versalitas, **anillo de puntuación de TMDb** con la nota y los votos reales, géneros y la acción principal «Buscar torrents»; en series se añade «Elegir episodio». Sinopsis, cifras, reparto y plataformas bajan a una banda bajo el escenario dentro del ancho de la página.
- **Carga**: el catálogo de Inicio pinta seis **tarjetas esqueleto** por fila mientras responde `/api/catalog` y la tabla de resultados tres **filas esqueleto** con el aviso `Buscando torrents…`; el contenedor se marca con `aria-busy`, los esqueletos son `aria-hidden` y se retiran siempre —también en error— para no dejar huecos.
- **Accesibilidad y movimiento**: foco visible con anillo cian `--ring`, enlace «saltar al contenido», etiquetas `sr-only` conservadas, contraste AA/AAA en texto y controles, `prefers-contrast: more` refuerza líneas y textos secundarios, `prefers-reduced-motion` desactiva animaciones y desplazamiento suave, y la barra inferior móvil flota por encima de `env(safe-area-inset-bottom)`. Las entradas animan `translate` y opacidad —nunca `transform`— para no competir con los efectos de hover, y en pantallas táctiles el hover de las tarjetas no se queda pegado.

### Ficha de series y anime

Las rutas `/torrent/tv/:id` y `/torrent/anime/:id` añaden un **panel de temporada** encima del buscador: píldoras `T1…Tn` cuando TMDb publica más de una temporada, selector temporada/episodio sincronizado con la URL (`?season=&episode=&auto=1`), el episodio en curso con su título y fecha reales, y la cuadrícula de episodios de la temporada con píldora `EP n`, miniatura 16:9, duración y nota.

- **Datos reales**: los episodios llegan de `/api/catalog?type=tv&id=…&season=…`; si una temporada no devuelve datos se muestra un aviso y no una cuadrícula vacía, y mientras se consulta se ven esqueletos de carga.
- **Temporadas largas**: con más de seis entregas aparece un buscador local de episodios (por número o título) con recuento `Mostrando X de N` y aviso de «sin coincidencias»; `Escape` limpia el filtro.
- **Teclado y enlaces**: cada tarjeta y cada píldora de temporada es un `<a href>` real (se puede abrir en otra pestaña), un clic normal relanza la tabla sin recargar y las flechas, `Inicio` y `Fin` recorren la cuadrícula con un único tabulador por lista. «Copiar enlace del episodio» copia la URL compartible con respaldo para navegadores sin Clipboard API.
- **Resultados**: la franja superior reúne el título con el código del episodio, el recuento real, el filtro de texto y «Actualizar» —que repite la consulta y queda desactivado mientras hay una búsqueda en curso—. La franja, la cabecera de columnas y el panel se ocultan con el atributo `hidden` desde JS, sin depender de `:has`.
- **Adaptación**: tramos para 1440+, 1100, 900, 760, 620 y 400 px y móvil en horizontal; dos tarjetas por fila en el teléfono y una en pantallas muy estrechas; objetivos táctiles de 44 px, campos a 16 px para que iOS no amplíe al enfocar y márgenes seguros para muescas (`env(safe-area-inset-*)`, `100svh`).

## Fuentes integradas

Las fuentes de categorías externas y los candidatos no activados están detallados en [media-sources.md](docs/media-sources.md).

El servidor consulta los adaptadores registrados, incluidos **Torrentio, FreeClaw, Peerflix, TorrentsDB, Magnetio, Comet, MediaFusion, LatinoBox, TorrentClaw, Meteor, Spanish Streams y StremThru Torz**, además de los índices torrent configurados. Los addons anidados se consultan internamente por HTTPS en `/stream/{type}/{id}.json` con IMDb; no se aceptan URLs de addons del usuario ni se vuelven a publicar sus manifiestos o configuradores.

Los resultados conservan `source` y `sources`, y la interfaz muestra la atribución de la fuente, pero **no ofrece un filtro local por proveedor**. Filtrar por texto, calidad, audio/subtítulos, idioma o seeders no repite las consultas. Si un proveedor falla, el diagnóstico marca la respuesta como parcial; integrar un adaptador no garantiza su disponibilidad externa. Algunos adaptadores internos pueden seguir usando servicios Beamup como fuentes: **Beamup ya no aloja esta web**.

## Filtros opcionales

La web pública **no impone idioma ni calidad por defecto**: sin seleccionar nada, ves todos los resultados. El cliente puede pedir un recorte con `languages` y/o `qualities`:

- `languages` acepta idiomas detectados (`ingles`, `espanol`, `ruso`, `coreano`, `japones`…); un release dual que incluya el idioma pedido sigue siendo válido.
- `qualities` acota a `2160p`, `1080p`, `720p` o `other`.
- Los parámetros `providers` y `debrid` de la URL **no cambian** las fuentes ni las credenciales del servidor.
- El navegador filtra localmente sin repetir la consulta; el servidor puede aplicar el recorte en la búsqueda cuando el cliente lo pide.

El parámetro `strictSpanish` se conserva para los scripts internos de Umbra, donde sí se exige español detectado (`latino`, `castellano`, `espanol`, `spa`). La web pública nunca activa esa política.

## Ejecución local

Requisitos: Node.js **22** (`.nvmrc`; `package.json` admite >=18.17.0 para el servidor local y las herramientas internas).

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm start
# http://localhost:3000
```

El servidor escucha en `0.0.0.0` y usa `PORT` (3000 por defecto). No hace falta ninguna clave para arrancar. Las fuentes de torrents y Cinemeta son externas: sin conexión o si degradan, la búsqueda puede devolver parcialidad, caché vacía breve o un error acotado; no inventa resultados.

Para reproducir el entorno de Cloudflare Workers sin publicar nada:

```bash
npm run cf:build
npm run cf:dev
# http://localhost:8787
```

Una credencial TMDb del servidor es necesaria para los catálogos y las fichas; nunca se envía al navegador. La búsqueda por título puede seguir utilizando las demás fuentes cuando TMDb no está configurado. Las variables de índices Torznab/Prowlarr/Jackett y de bases de audio son configuración privada del motor.

## Superficie HTTP pública

| Ruta | Contrato |
| --- | --- |
| `GET /` | Portada, buscador, fuentes y estado; el build añade una meta con el SHA |
| `GET /search`, `GET /torrents` | Buscador universal reutilizable; admite `q`, `type`, `tmdb`, `imdb`, `season` y `episode` en la URL |
| `GET /movies`, `GET /tv`, `GET /anime` | Catálogos en directo de películas, series y anime desde `/api/catalog` |
| `GET /torrent/movie/:id`, `GET /torrent/tv/:id`, `GET /torrent/anime/:id` | Ficha limpia con metadatos TMDb y búsqueda de torrents; el slug final es opcional y se acepta el formato con slug e ID en la consulta (`/torrent/tv/fantstico?id=19538&season=1&episode=1`). En series y anime la ficha incluye el selector de temporada/episodio y la tabla de torrents de ese episodio |
| `GET /audio`, `/books` | Buscadores explícitos de metadatos/portadas: Apple iTunes y Open Library; las tarjetas abren la fuente externa, no torrents |
| `GET /faqs` | Preguntas frecuentes en español |
| `GET /legal` | Centro legal y estado de los datos del operador |
| `GET /terms` | Términos de uso |
| `GET /privacy` | Política de privacidad |
| `GET /cookies` | Cookies y almacenamiento local |
| `GET /dmca` | Procedimiento de notificación y contra-notificación |
| `GET /health` | `ok`, `service`, `version`, uptime, modo del limitador y `commit`/`revision`; sin caché y exenta del límite por IP |
| `GET /api/status` | `ok`, `version`, `startedAtMs`, `nowMs` y `commit`/`revision`; alimenta el contador de la portada |
| `GET /deploy-revision.json` | Identidad estática del artefacto: versión, SHA corto/completo y contexto; `no-store` |
| `GET /api/torrent-search` | Búsqueda por `name`, `tmdb` o `imdb`, con `type` y episodios; `languages`/`qualities` son filtros opcionales |
| `GET /api/torrent-search/titles?q=…` | Sugerencias desde dos caracteres |
| `GET /api/catalog` | Listas reales de TMDb para portada y catálogos; sin credencial responde 503 |
| `GET /api/catalog?type=movie\|tv&id=…` | Ficha individual normalizada para las rutas `/torrent/...` |
| `GET /api/media-search?category=games, music, audio o books&q=…` | Metadatos y portadas reales de las categorías externas; requiere envío explícito del formulario |
| `GET /api/metrics` | Sólo si se define `METRICS_TOKEN`; exige `Authorization: Bearer …` |

`/manifest.json`, `/configure`, `/stream/...`, `/catalog/...`, `/meta/...`, rutas tokenizadas y las antiguas rutas `/api/platforms`, `/api/bot/*`, `/api/cinemeta/*` y `/api/direct-sources` devuelven JSON 404 con `Cache-Control: no-store`. `/donation` y sus antiguos assets también responden 404. Una ruta estática inexistente cae en el 404 sencillo.

Los textos legales usan únicamente la marca pública Torrent Pro. **Razón social, domicilio, jurisdicción, contacto de privacidad y correo/agente DMCA están marcados como pendientes de confirmar**; deben completarse con datos verificables antes de dar por definitiva la documentación del operador.

Se conservan los límites por IP, presupuesto `REQUEST_BUDGET_MS`, cancelación, caché acotada, timeouts y cabeceras de seguridad/caché. La versión de `/health` y `/api/status` procede del **paquete web**, no de `addon/config.js`. Para distinguir contenido con la misma versión, ambos endpoints exponen el SHA como `commit` corto y `revision` completa. En Cloudflare el build captura `COMMIT_REF` en un módulo generado; no se depende de que esa variable llegue al Worker en runtime. `GIT_REV` se conserva para ejecuciones legacy.

## Verificación

```bash
npm test                              # suite completa, sin fuentes externas reales
node scripts/http-smoke.js            # servidor + upstreams simulados, HTTP real
npm run cf:build                      # genera dist/ y el módulo de identidad del Worker
node scripts/deploy-check.js --offline
npm run cf:dev                       # wrangler dev local, sin publicar
```

El smoke comprueba portada, páginas legales, salud, estado, búsqueda Nombre/TMDb/IMDb, autocompletado, español genérico/latino/castellano, un release dual, rechazo de inglés y `unknown`, saneado de trackers, intentos hostiles de cambiar la política y 404 de las rutas addon y de apoyo retiradas. Los fixtures de Torrentio, FreeClaw, Peerflix y StremThru Torz verifican atribución, `fileIdx` y una fusión que conserva todos los orígenes; `test/provider-integration.test.js` recorre todo el registro de addons. El smoke también comprueba el aviso DMCA expreso de que no se almacenan archivos de vídeo, torrents ni contenido multimedia, sin ocultar las cachés y los registros técnicos. Son respuestas simuladas, no una sonda de disponibilidad real.

Para comprobar una instancia ya desplegada:

```bash
node scripts/live-version.js https://TU-HOST
EXPECTED_COMMIT="$(git rev-parse HEAD)" node scripts/live-version.js https://TU-HOST
EXPECTED_COMMIT="$(git rev-parse HEAD)" node scripts/deploy-check.js --strict https://TU-HOST
```

La comprobación estricta exige que coincidan **tres identidades independientes**: el Worker (`/health` y `/api/status`), el metadata estático (`/deploy-revision.json`) y la meta SHA de la portada. También exige que Open Graph/Twitter usen el origen exacto del deploy y rechaza referencias al antiguo host Beamup. Después verifica contenido, APIs, DMCA y rutas retiradas. Un workflow verde o una versión igual no bastan.

## Despliegue y operación en Cloudflare Workers

- [Arquitectura y separación público/interno](docs/architecture.md)
- [Build y despliegue en Cloudflare Workers](docs/deploy.md)
- [Integración Git, previews y verificación](docs/cloudflare-actions.md)
- [Límites, caché, métricas y auditoría](docs/operations.md)
- [Fiabilidad e historial](docs/reliability.md)
- [Herramientas internas de Umbra](docs/umbra-aportar.md)

`wrangler.toml` fija `worker/index.js` como entrada y `dist/` como Workers Assets. Cloudflare publica `main` y los deploy previews mediante su integración Git; `.github/workflows/cloudflare-verify.yml` sólo espera y verifica el SHA/contenido, **no despliega ni reintenta**. La URL por defecto es `https://www.torrent-pro.top`; se puede cambiar con las variables de Actions `CLOUDFLARE_WORKER_URL` (y `CLOUDFLARE_ACCOUNT_ID` para las previews).

Las credenciales de proveedores, TMDb, Redis, métricas y auditoría se configuran como **secretos** del **Worker** en Cloudflare (`Settings → Variables and Secrets`), no como Variables de texto, en `wrangler.toml`, en el navegador ni en el repositorio. Después de guardarlos hay que publicar el Worker. `keep_vars = true` conserva además las Variables de texto del dashboard durante los deploys con Wrangler. Los estáticos los sirve la red Cloudflare; las APIs y los 404 dinámicos los atiende el Worker. La caché y los contadores en memoria son por instancia: para límites compartidos hay que configurar Upstash/Redis y verificarlo en producción.

## Seguridad y privacidad

La CSP no permite scripts inline ni conexiones de terceras partes desde el navegador, y ya no incluye excepciones de Ko-fi. Los resultados se insertan con `textContent`; no se aceptan URLs de proveedores como HTML. Los magnets públicos se reconstruyen con trackers permitidos y se eliminan credenciales o destinos privados. Las métricas y los logs de auditoría no publican IPs en claro, tokens ni consultas completas; define `METRICS_TOKEN` y `AUDIT_IP_SALT` como variables del Worker. Los detalles de almacenamiento local del navegador están en `/privacy` y `/cookies`.
