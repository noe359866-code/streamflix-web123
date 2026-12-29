# Arquitectura y límites de responsabilidad

## Separación deliberada: web pública y motor interno

El repositorio contiene dos cosas que no deben confundirse:

1. **Una aplicación web pública de búsqueda**, servida por `server.js` y `addon/web-http.js`.
2. **Un motor interno de torrents/configuración/proveedores**, usado por esa búsqueda, las pruebas y las herramientas de Umbra. No es una superficie de instalación y no debe montarse en el servidor público.

No hay reproductor de iframes, configurador público ni addon de Stremio. La interfaz tiene catálogos reales de películas/series y fichas limpias, además de buscadores de metadatos y portadas para juegos, música, audio y libros. Esas últimas fuentes son externas y no forman parte del motor de torrents; no se inventan títulos ni imágenes. `addon/index.js` y `addon/config.js` se conservan porque el motor y los scripts internos los importan. Su existencia no implica que `/manifest.json`, `/configure`, `/stream`, `/catalog` o `/meta` estén publicados: el router web los devuelve 404.

## Frontend sin build

| Archivo | Responsabilidad |
| --- | --- |
| `public/index.html`, `public/css/site.css`, `public/css/torrent-search.css`, `public/js/torrent-search.js` | Portada `/`: identidad Torrent Pro «Crimson» (carmesí + coral, ver README), búsqueda por Nombre/TMDb/IMDb, película/serie y S/E, sugerencias, desambiguación, filtros locales por texto/calidad/idioma/seeders, atribución de orígenes y copia de magnet/hash |
| `public/js/catalog.js`, `public/css/catalog.css` | Catálogo de portada con hero cinematográfico y filas de tarjetas, usando backdrops, logotipos y carátulas reales de TMDb. Las tarjetas con identidad TMDb abren `/torrent/movie/:id?auto=1` o `/torrent/tv/:id?auto=1`; la ficha inicia la búsqueda de torrents porque la pulsación fue una acción explícita del usuario. Las rutas directas sin `auto=1` no consultan solas. Sin ID válido las tarjetas quedan desactivadas como «ficha no disponible». El catálogo llega en directo desde `GET /api/catalog` (`addon/web-catalog.js`, proxy con credenciales TMDB del servidor y caché de 5 min); sin credencial responde 503 y la portada muestra un aviso |
| `public/catalog.html`, `public/js/category-catalog.js` | Rutas `/movies` y `/tv`: rejillas de tarjetas reales con orden local y enlaces a `/torrent/...?auto=1` para abrir la ficha e iniciar la búsqueda; no hay fixtures de catálogo en el cliente |
| `public/person.html`, `public/js/person.js` | Ruta `/person/:id`: ficha de reparto con biografía y créditos reales de TMDb, destino de los nombres del reparto en las fichas; se alimenta de `GET /api/catalog?person=…` (`addon/web-catalog.js`) y sin credencial responde 503 como el resto del catálogo |
| `public/collection.html`, `public/js/collection.js` | Ruta `/collection/:id`: saga de TMDb (`GET /api/catalog?collection=…`) con sus películas en orden de estreno y acceso a la ficha de cada una; sin credencial responde 503 como el resto del catálogo |
| `public/js/watchlist.js` | «Mi lista»: obras guardadas en el dispositivo con `localStorage` (`tp:watchlist`), sin cuenta ni servidor. La ficha añade o quita y la portada pinta la fila `#cat-milista`; entradas inválidas, duplicadas o con póster de otro host se descartan |
| `public/providers.html`, `public/collections.html` | Índices estáticos de exploración: `/providers` enlaza el catálogo por plataforma (películas y series) y `/collections` agrupa las colecciones temáticas por género. Sin JavaScript y sin llamadas a la API |
| `public/site.webmanifest`, `addon/sitemap.js`, `public/robots.txt` | Instalación como app (nombre, iconos 512/192/180 y accesos directos) y descubrimiento: `/sitemap.xml` se sirve dinámicamente con las URLs absolutas del origen público y `robots.txt` lo anuncia |
| `public/js/site.js`, `search.js`, `detail.js`, `public/css/experience.css` | Navegación compartida, menú móvil, `/search` y `/torrents`, fichas limpias y sistema visual español común |
| `public/games.html`, `music.html`, `audio.html`, `books.html`, `faqs.html` | Páginas estáticas en español. Juegos usa Steam (endpoint no oficial), música y audio usan Apple iTunes y libros usa Open Library; cada formulario consulta explícitamente `/api/media-search` y enlaza a la fuente externa |
| `public/js/media-catalog.js` | Buscadores y tarjetas de las cuatro categorías; no consulta al cargar, inserta texto con `textContent`, valida URLs HTTPS y no genera enlaces `/torrent/...` |
| `addon/web-media.js` | Proxy y normalización de Steam, Apple iTunes y Open Library; allowlists de dominios, caché de 5 min, límites de resultados, cuota local por proveedor y errores públicos. Apple puede declarar una portada de respaldo para reintentar otra resolución |
| `addon/web-pages.js` | Mapa único de rutas limpias para `server.js` y `worker/index.js`; las rutas desconocidas no caen en la portada |
| `public/legal.html`, `terms.html`, `privacy.html`, `cookies.html`, `dmca.html`, `public/css/legal.css` | Rutas `/legal`, `/terms`, `/privacy`, `/cookies` y `/dmca`, con pie común y datos del operador pendientes explícitos |
| `public/images/torrent-pro-*.png` | Logotipo RGBA transparente, icono, favicon, Apple Touch Icon y imagen social 1200×630 |

Las sondas, límites y candidatos no activados de estas fuentes están registrados en [media-sources.md](media-sources.md).

La antigua página y los assets de apoyo fueron eliminados; `/donation` responde 404. La CSP no conserva excepciones de Ko-fi y el router histórico tampoco inserta sellos de Discord. Los documentos legales no inventan razón social, jurisdicción ni correo DMCA: esos datos aparecen como pendientes.

`public/js/torrent-search.js` presenta las etiquetas de audio y subtítulos devueltas por el servidor y aplica los filtros locales de texto, calidad, audio/subtítulos (idioma) y seeders. No duplica la política `strictSpanish`: esa guarda pertenece al motor y se activa sólo para consumidores internos como Umbra.

No se compila ni se instala un framework de navegador. Los datos se insertan con `textContent`. La CSP mantiene las conexiones de la API en el mismo origen; las imágenes externas HTTPS se validan por dominio en el proxy y en el cliente. El navegador no recibe credenciales TMDb, Torznab, debrid ni de bases de audio.

### Filtros opcionales de la web

La web pública **no** impone una política de idioma fija por defecto: `/api/torrent-search` devuelve todos los resultados y el cliente filtra localmente o pide al servidor un recorte por `languages`/`qualities`. `addon/web-torrents.js` expone los parámetros opcionales `languages` y `qualities`; cuando el cliente los elige, el motor los aplica con cupo ampliado. Sin selección no hay `audioFilter` en las estadísticas.

El motor conserva el parámetro `strictSpanish` para los scripts internos de Umbra: cuando se activa, `addon/web-torrents.js` aplica la guarda final (español detectado: `espanol`, `latino`, `castellano`, `spa`; los duales con español conservan su elegibilidad; `unknown`, vacío, inglés sólo y otros quedan fuera) y marca la caché con `spanish-strict`. La clave de caché strict no se reutiliza para una petición flexible y viceversa. La web pública nunca activa `strictSpanish`: los query parameters `languages`/`qualities` son filtros opcionales del cliente, no una API de configuración, y `providers`/`debrid` no cambian las fuentes ni las credenciales.

## Entrada HTTP y módulos compartidos

| Módulo | Responsabilidad |
| --- | --- |
| `server.js` | Servidor local: estáticos, rutas limpias mediante `pageAssetForPath`, 404 sencillo, CSP y demás cabeceras; delega la API pública en `handleWebApiRequest` |
| `worker/index.js` | Entrada de Cloudflare Workers (Fetch API): APIs, 404 dinámicos y routing; los estáticos de `dist/` los sirve Workers Assets |
| `worker/node-shim.js` | Adapta `Request`/`Response` de Workers al `req`/`res` estilo Node que usa el motor; la IP del cliente sale de `CF-Connecting-IP` |
| `addon/web-security.js` | CSP, HSTS y cabeceras compartidas por el servidor local y el Worker |
| `addon/web-http.js` | **Allowlist pública**: `/health`, `/api/status`, `/api/metrics`, `/api/torrent-search`, `/api/torrent-search/titles`, `/api/catalog` (listas y ficha individual) y `/api/media-search` (metadatos/portadas externas); todo lo demás conocido o desconocido de la API es 404 `no-store` |
| `addon/web-media.js` | Fuentes de juegos, música, audio y libros; no consulta ni modifica `addon/web-torrents.js`, el motor de torrents o `public/js/search.js` |
| `addon/http-shared.js` | Utilidades comunes de JSON, compresión, caché, tareas, cabeceras y presupuesto |
| `addon/legacy-http.js` | Router histórico interno para pruebas y herramientas; `server.js` no lo monta |
| `addon/http.js` | Fachada de compatibilidad sobre `legacy-http.js`; tampoco es la entrada pública |
| `addon/web-version.js` | Lee la versión de `package.json`; es la única fuente de versión pública |
| `addon/deploy-info.js` | Lee `CF_DEPLOY_REVISION`/`NETLIFY_DEPLOY_REVISION` generadas en build (o `GIT_REV` legacy) y normaliza el SHA corto/completo para verificar el contenido desplegado |
| `scripts/netlify-build.js` | Captura `COMMIT_REF`, genera el módulo de identidad, copia `public/` a `dist/` y marca HTML/metadata con el SHA |
| `scripts/cloudflare-build.js` | Build del Worker: SHA/versión, `worker/generated/deploy-meta.js`, `dist/` con SHA y origen público inyectados |
| `addon/rate-limit.js` | Categorías históricas internas y `classifyWebInboundRoute` para la superficie web |

La allowlist evita que añadir una ruta al router legado la exponga accidentalmente. Las respuestas JSON conservan `Vary: Accept-Encoding` cuando corresponde, caché explícita y `no-store` en errores/degradación. El presupuesto, timeouts, cancelación, rate limiting y métricas siguen en los módulos compartidos.

## Motor de búsqueda

| Módulo | Responsabilidad interna |
| --- | --- |
| `addon/web-torrents.js` | Entrada de búsqueda, resolución de obra, IDs, opciones internas y guarda strict de la web |
| `addon/umbra-tecnica.js` | Vocabulario cerrado de `technical` (códec, rango dinámico, contenedor, audio, bits): traduce lo inequívoco, deja `unknown` lo ambiguo y rebaja los campos que el sitio rechaza |
| `addon/umbra-descarte.js` | Descarte exhaustivo: **todas** las combinaciones de idioma × calidad × semillas, motivos completos por torrent y la combinación que los aceptaría |
| `addon/umbra-resiliencia.js` | Clases de error, reintentos con espera exponencial solo de lo repetible y presupuesto de fallos que cierra la tanda en orden |
| `addon/index.js` | Fachada del motor y exports usados por búsqueda, Umbra y pruebas |
| `addon/config.js` | Defaults y validación del motor interno; **no** genera un manifiesto público ni determina `WEB_VERSION` |
| `addon/sources.js`, `addon/providers/` | Adaptadores y consultas concurrentes con plazos/coalescing |
| `addon/stream-results.js` | Fusión por infoHash, filtros internos, calidad, orden y colector web |
| `addon/languages.js` | Detección compartida de audio/subtítulos; no decide por sí sola la política pública |
| `addon/cinemeta-meta.js`, `addon/platforms.js` | Resolución interna de fichas e IDs; TMDb opcional permanece en el servidor |
| `addon/release-sanity.js`, `addon/series-title.js`, `addon/otras-peliculas.js` | Antifraude y correspondencia de obra; no se relajan para la web |
| `addon/common.js`, `addon/request.js`, `addon/compat.js` | Normalización, transporte acotado y runtime fetch |
| `addon/rate-limit.js`, `addon/audit.js` | Límites por IP/categoría y auditoría sin IPs ni queries en claro |

### Addons como fuentes internas

`addon/providers/stremio-addon.js` declara los doce adaptadores anidados registrados. `addon/sources.js` los despacha con los mismos límites y aislamiento de errores que el resto de proveedores; sólo construyen consultas HTTPS `/stream/{type}/{id}.json` por IMDb y exigen un infohash BTIH válido. No se consulta un manifiesto, catálogo o configurador público ni se aceptan URLs de addons desde el navegador.

`addon/stream-results.js` fusiona por infohash y `webTorrentDetail` expone `source` y la lista completa `sources`. La interfaz muestra esa atribución, pero no tiene un selector `#ts-filter-source` ni un filtro local por origen: los filtros disponibles son texto, calidad, audio/subtítulos (idioma) y seeders. Los fixtures HTTP verifican Torrentio, FreeClaw, Peerflix y StremThru Torz; la suite parametrizada recorre los doce adaptadores. El parser conserva `description`, `fileIdx` y la evidencia de audio de Torz y FreeClaw —incluidas banderas y `Multi-audio` con un filename genérico— sin contar las líneas de subtítulos como audio. Esto prueba integración y normalización, no disponibilidad externa sostenida.

El resto de módulos de catálogos, manifiesto, debrid, HLS, ratings y proveedores abiertos sigue siendo código interno legado. No se borra mientras Umbra/pruebas lo utilicen, pero **no tiene rutas públicas**. Sus documentos históricos describen ese motor, no una instalación disponible en esta web.

## Umbra: consumidor interno, no ruta pública

`addon/umbra-*.js` y `scripts/umbra-*.js` se ejecutan como mantenimiento/automatización. Reutilizan `searchWebTorrents` y el motor para elegir releases, aplicar los idiomas que pida el operador y verificar audio real cuando está configurado. Ningún proceso HTTP público importa las herramientas de publicación ni expone la cookie `UMBRA_COOKIE`.

La diferencia esencial es que Umbra puede pedir `unknown` o un conjunto concreto de idiomas, incluso con `strictSpanish`; la web pública usa filtros opcionales (`languages`/`qualities`) y no exige idioma alguno por defecto. Véase [umbra-aportar.md](umbra-aportar.md).

## Despliegue en Cloudflare Workers

`server.js` sigue sirviendo la web local en `0.0.0.0:$PORT`, con CSP sin inline, `Referrer-Policy`, `Permissions-Policy`, protección de framing y HSTS en las condiciones verificadas por las pruebas. En producción, `wrangler.toml` publica `dist/` como Workers Assets y `worker/index.js` atiende las APIs y los 404 dinámicos mediante **Cloudflare Workers** (Fetch API, con el adaptador `worker/node-shim.js` para el motor `req`/`res`). Los archivos estáticos tienen prioridad; no se monta el router histórico.

El build captura `COMMIT_REF` y genera un módulo ignorado con `CF_DEPLOY_REVISION`, la versión y `NODE_ENV=production` antes de empaquetar el Worker. También marca los HTML y `deploy-revision.json` con el mismo SHA. Los scripts comprueban `WEB_VERSION` contra `package.json` y el lock. En vivo exigen `/health`, `/api/status`, `/deploy-revision.json`, `/`, las cinco rutas legales y el autocompletado, y comprueban 404 en manifiesto/configurador/stream/catalog/meta y `/donation`. Cuando Actions indica `EXPECTED_COMMIT`, comparan el SHA en el Worker, metadata estático y portada; una versión idéntica no basta para declarar el contenido actualizado. No ejecutan `stremio-addon-linter`: no hay addon público que validar; los adaptadores son sólo fuentes internas de búsqueda. Detalles en [deploy.md](deploy.md) y [cloudflare-actions.md](cloudflare-actions.md).

## Verificación

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
node scripts/http-smoke.js
npm run cf:build
node scripts/deploy-check.js --offline
```

Las pruebas usan fixtures y transporte simulado. El smoke levanta HTTP real y sustituye sólo el transporte saliente: verifica el filtro strict, releases duales, rechazo de inglés/unknown, parámetros hostiles, saneado de magnets, páginas legales, rutas retiradas, atribución Torrentio/FreeClaw/Peerflix/StremThru Torz, conservación de `fileIdx` y fusión de fuentes. La suite parametrizada comprueba los doce adaptadores registrados. No afirma disponibilidad de fuentes externas en producción.
