# Fuentes de portadas para categorías externas

Fecha de la investigación y de las sondas: **2026-12-27 (UTC)**. Este documento describe qué está integrado en la web y qué quedó como candidato no activado. No es una garantía de disponibilidad, licencia o condiciones de uso de los proveedores.

## Fuentes activas

### Juegos — Steam Store

- Endpoint utilizado: `https://store.steampowered.com/api/storesearch/` con `term`, `l=spanish` y `cc=NI`.
- Es un **endpoint no oficial**, sin API key. No debe presentarse como la Steam Web API oficial ni como un servicio con SLA.
- La sonda devolvió `items` con `type`, `id`, `name`, `tiny_image`, `platforms` y `metascore`. La normalización sólo acepta aplicaciones con una imagen HTTPS de un dominio Steam permitido.
- La imagen disponible en esta respuesta es una cápsula panorámica, no un póster vertical. Las tarjetas de juegos usan esa proporción y enlazan a `https://store.steampowered.com/app/:id/`.
- La cuota local del proceso para Steam es de 30 llamadas/minuto, independiente de los límites por IP y no compartida entre instancias.
- No se consultan RAWG, IGDB ni SteamGridDB porque requieren credenciales que no están configuradas en el entorno local.

Referencia de cliente revisada, sin copiar su código: [`jpechaves/steam_api`](https://github.com/jpechaves/steam_api). Declara estos storefront endpoints como no oficiales y sin key.

### Música — Apple iTunes Search API

- Endpoint utilizado: `https://itunes.apple.com/search` con `entity=album`, `country=ES` y un máximo de 8 resultados por consulta.
- No requiere API key. La sonda de álbumes devolvió `collectionName`, `artistName`, `collectionViewUrl`, `artworkUrl100`, `releaseDate`, `primaryGenreName` y `trackCount`.
- Las URLs de imagen de `*.mzstatic.com` se validan y, cuando el patrón lo permite, se solicitan a 600×600. Las tarjetas enlazan a Apple Music.
- La [documentación de Apple](https://developer.apple.com/library/archive/documentation/AudioVideo/Conceptual/iTuneSearchAPI/Searching.html) documenta aproximadamente 20 llamadas por minuto y los campos de arte. La caché de proceso y el límite de entrada reducen repeticiones. Además, este proceso aplica una cuota local conservadora de 18 llamadas/minuto a iTunes (audio consulta dos entidades por búsqueda); es por instancia, no un límite global de Cloudflare. La tarjeta puede indicar un URL de arte a 600 px y conservar el original como respaldo si falla la imagen. No sustituye una revisión de condiciones antes de un despliegue.

### Audio — Apple iTunes Search API

- Se consultan por separado `entity=podcast` y `entity=audiobook`, también con `country=ES`.
- Si una entidad falla y la otra devuelve resultados, la respuesta marca `partial: true` y la interfaz avisa. Si ambas fallan, la API devuelve un error público sin detalles internos.
- Las tarjetas enlazan a Apple Podcasts o Apple Books. La web no aloja ni reproduce archivos de audio.

### Libros — Open Library

- Búsqueda: `https://openlibrary.org/search.json` con `q`, `limit=12` y los campos `key,title,author_name,first_publish_year,cover_i`.
- Portadas: `https://covers.openlibrary.org/b/id/:cover_i-M.jpg`.
- Se omiten obras sin `cover_i` válido o con una clave de obra no válida. Las tarjetas enlazan a la obra en Open Library.
- La cuota local del proceso para Open Library es de 30 llamadas/minuto; como Steam, no es un contador compartido entre instancias.
- La [documentación de Covers API](https://openlibrary.org/dev/docs/api/covers) prohíbe crawling/descarga masiva y limita algunas consultas por ISBN/OCLC/LCCN. La interfaz hace búsquedas explícitas, no un crawl.

## Candidatos no activados

| Candidato | Evidencia y motivo de no activación |
| --- | --- |
| Deezer | `https://api.deezer.com/search/album` respondió con `cover_xl` y `cover_big` en la sonda. La página oficial de desarrolladores redirige a login y aceptación de términos; no se activó sin revisar ese contrato. |
| Google Books | La sonda de `www.googleapis.com/books/v1/volumes` no devolvió una respuesta legible en esta sesión. No se integró como fuente verificada. |
| MusicBrainz / Cover Art Archive | La sonda de MusicBrainz no devolvió una respuesta legible. Quedan como candidatos posteriores, no como fuente activa. |
| RAWG | La [documentación oficial](https://rawg.io/apidocs) exige API key en cada request. No hay credencial configurada. |
| IGDB | Requiere credenciales de Twitch; no hay credenciales configuradas. |
| SteamGridDB | La API v1 y endpoints legacy están obsoletos/deshabilitados según la documentación consultada; la autenticación actual no quedó verificada. No hay clave configurada. |
| `jame25/foo_artwork` | Es un componente de escritorio para foobar2000, no una API web lista para este Worker. Su README documenta Deezer, iTunes, Last.fm, MusicBrainz y Discogs; no se copió código. |
| `imranansari/book-covers-api` | Fork antiguo de una API federada. Amazon usa Puppeteer/scraping y el proyecto no es una base recomendada para esta integración. Open Library se eligió directamente. |

## Controles de la integración

- El navegador consulta sólo `/api/media-search`; las llamadas a proveedores se hacen desde el servidor.
- No hay consulta automática al abrir `/games`, `/music`, `/audio` o `/books`.
- Las URLs de enlaces e imágenes se limitan a HTTPS y a los dominios permitidos por cada proveedor. No se aceptan credenciales en las URLs.
- Las respuestas de error y las consultas no se guardan en caché pública. La caché de proceso dura 5 minutos y el navegador declara `private, max-age=60`.
- Las tarjetas usan `textContent` y enlaces externos con `noopener noreferrer nofollow`; no apuntan a `/torrent/movie/...` ni `/torrent/tv/...`.
- No se modificó el motor de torrents, `addon/web-torrents.js` ni `public/js/search.js`.

## Verificación local

Las pruebas `test/web-media.test.js` y `test/site-experience.test.js` cubren normalización, validación, caché, cuota local, fallos parciales, URLs inseguras, respaldo de imágenes y comportamiento del formulario. Las sondas en vivo anteriores verificaron respuestas de iTunes, Open Library y Steam; **no equivalen a una verificación de Producción ni garantizan que las imágenes carguen desde todos los navegadores**.

## Pendientes antes de Production

- Comprobar en un navegador real la carga de las portadas, los fallbacks y la adaptación responsive; las pruebas con jsdom no certifican renderizado ni CORS/hotlinking.
- Revisar las condiciones, atribución y reglas de caché/descargas de imágenes de Steam, Apple y Open Library antes de publicar. Las páginas de privacidad y cookies declaran los dominios que recibe el navegador, pero no sustituyen esa revisión jurídica.
- Repetir sondas reales de cada proveedor y verificar Producción, sus cabeceras y sus límites. La reproducción local y el dry-run no autorizan un despliegue.
