# Estudio de póster y ficha / OpenPosterDB

## Estado y fuente de verdad

Revisión documental realizada el **20 de diciembre de 2026** contra OpenPosterDB **1.4.1**, commit oficial [`5b19cba8090f85da97992920b6044702fe7b6da9`](https://github.com/PNRxA/openposterdb/tree/5b19cba8090f85da97992920b6044702fe7b6da9). Contraste posterior con la instancia pública **v1.12.0** (`/api/free-key/settings`) y su `docs/api.md` vigente: los defaults curados por tipo de imagen no han cambiado (`bc`/3 en póster, `tr`/`v`/5 en backdrop) y la API admite además `fit`, `imageSize`, `font_size` e insets de borde, que el builder de Magnetar fija desde entonces. La instancia pública anuncia la misma versión en `/docs`.

Hay que distinguir tres planos:

1. **Contrato oficial:** rutas y parámetros contrastados con `docs/api.md` y con el código Rust de ese commit.
2. **Implementación de Magnetar:** pruebas unitarias, jsdom y HTTP con respuestas simuladas.
3. **Servicio público real:** disponibilidad, imagen resultante y comportamiento en cada cliente.

En el tercer plano, la integración **sigue sin validar el render real**:

- `https://openposterdb.com/api/free-key/settings` respondió HTTP 200 con los ajustes públicos.
- `https://openposterdb.com/t0-free-rpdb/isValid` respondió `{"valid":true}`. Esto sólo valida la clave, no la resolución de títulos ni la generación de imágenes.
- Las sondas de póster IMDb y backdrop TMDb realizadas en la fase anterior de integración devolvieron **HTTP 500**, incluidas sondas con `ratings_limit=0`; no se repetieron las imágenes en esta pasada documental. No se obtuvo una causa suficiente para atribuirlos a los badges, a un ID concreto o a la configuración de Magnetar, ni para afirmar que sigan reproduciéndose hoy.
- No hay aprobación visual en Stremio, Nuvio o WuPlay. Las pruebas HTTP de Magnetar usan respuestas simuladas y no demuestran disponibilidad del proveedor.

## Modos de presentación de Magnetar

`displayMode` es opcional y `parseConfig` admite tres valores:

| Valor | Información JSON/tarjeta | Imagen de póster |
| --- | --- | --- |
| `info` | Activada | Original; no se aplica ningún proveedor |
| `poster` | Desactivada | Se aplica el proveedor elegido, si hay ID compatible |
| `both` | Activada | Se aplica el proveedor elegido, si hay ID compatible |

La configuración nueva empieza en `info`. Los tokens sin `displayMode` conservan el comportamiento legacy; la UI no añade el campo salvo que se modifique la presentación. Los interruptores heredados `ratings.enabled` y `ratings.includeMeta` se conservan al restaurar esos tokens, pero en un modo nuevo la salida efectiva la gobierna `displayMode`.

En `poster`, Magnetar no añade la línea de notas, `imdbRating` ni enlaces de categoría `Ratings`; también elimina esos datos si ya venían en la metadata base. Conserva la sinopsis y los enlaces de otras categorías. Evita las consultas de agregador JSON, MDBList, TMDb Ratings e índices públicos, pero todavía obtiene la metadata base necesaria. El manifiesto anuncia `meta` para información y para un póster personalizado; no lo anuncia sólo por elegir `poster` con imagen estándar.

## Esquema implementado por Magnetar

Ejemplo de token decodificado:

```json
{
  "displayMode": "both",
  "posterProvider": "openposterdb",
  "posterOptions": {
    "position": "br",
    "badgeStyle": "h",
    "labelStyle": "o",
    "badgeSize": "m",
    "badgeShape": "r",
    "badgeBackground": "d",
    "ratingsLimit": 4,
    "backdrops": true
  }
}
```

Esta es una **allowlist local**, no una copia de todos los parámetros de OpenPosterDB:

| Campo local | Valores | Parámetro o efecto upstream | Predeterminado local |
| --- | --- | --- | --- |
| `position` | `bc,tc,l,r,tl,tr,bl,br` | `position` | `bc` |
| `badgeStyle` | `d,h,v` | `badge_style` | `h` |
| `labelStyle` | `t,i,o` | `label_style` | `o` |
| `badgeSize` | `xs,s,m,l,xl` | `badge_size` | `m` |
| `badgeShape` | `r,p` | `badge_shape` | `r` |
| `badgeBackground` | `d,k,t,n` | `badge_background` | `d` |
| `ratingsLimit` | entero `0..10` | `ratings_limit` | `3` |
| `backdrops` | booleano | **Sólo local:** decide si también se sustituye `background`; no se envía como query param | `false` |

La UI omite del token los valores que coinciden con estos predeterminados. Al leer el token, el backend completa los ausentes y el builder **envía todos los parámetros visuales y de límite**, incluso cuando coinciden con el predeterminado local. Por tanto, «sparse en el token» no significa «se heredan todos los defaults del operador público».

Claves desconocidas, valores fuera de lista, límites fraccionarios/fuera de rango y `posterOptions` combinado con otro proveedor invalidan el token. El límite general de 8192 caracteres se mantiene.

### Defaults públicos observados frente a los que Magnetar envía

La respuesta pública de settings puede cambiar cuando el operador modifica la instancia. El **20 de diciembre de 2026** mostraba estas diferencias relevantes:

| Ajuste | Default público de póster | Default público de backdrop | Default enviado por Magnetar |
| --- | --- | --- | --- |
| Límite de ratings | `3` | `5` | `3` en póster, `5` en backdrop |
| Posición | `bc` | `tr` | `bc` en póster, `tr` en backdrop |
| Estilo | `d` | `v` | `h` en póster, `v` en backdrop |

En esa misma respuesta, etiqueta `o`, tamaño `m`, forma `r` y fondo `d` coincidían con los valores locales. Magnetar aplica ahora **un diseño curado por tipo de imagen** (`OPEN_POSTERDB_POSTER_DESIGN` / `OPEN_POSTERDB_BACKDROP_DESIGN` en `addon/catalog-options.js`), los mismos de los ejemplos oficiales: fila inferior centrada de 3 badges en el póster y columna superior derecha en el backdrop. Con los valores predeterminados del póster, el backdrop usa su diseño propio (`tr`/`v`/5); una opción explícita distinta del default en posición, estilo o límite se respeta tal cual en ambas imágenes, como antes. El builder fija además `fit=blur` e `imageSize=medium` en el póster (marco 2:3 exacto, sin recortes del contenedor) y `imageSize=medium` con `edge_inset_x=2`/`edge_inset_y=5` en el backdrop (margen frente al recorte del cliente), junto con `font_size=m` en ambos.

## Rutas y IDs generados

La clave gratuita pública es `t0-free-rpdb` y el origen es `https://openposterdb.com`. La clave está fijada tanto en `addon/catalog-options.js` como en el builder de la preview de `public/js/config-poster-studio.js`; no es un campo editable. No se acepta ni se reenvía una clave privada de OpenPosterDB. RPDB es una integración independiente y su clave privada viaja sólo en el enlace personal.

Rutas construidas:

- Póster IMDb: `/t0-free-rpdb/imdb/poster-default/{ttID}.jpg?...`.
- Póster TMDb, si no hay IMDb: `/t0-free-rpdb/tmdb/poster-default/{movie|series}-{id}.jpg?...`.
- Backdrop: prefiere `/tmdb/backdrop-default/{movie|series}-{id}.jpg` y usa `/imdb/backdrop-default/{ttID}.jpg` como fallback.
- La query incluye los parámetros visuales del diseño por tipo, `font_size=m`, `ratings_limit`, `ratings_order` y `ratings_exclude`; el póster añade `fit=blur` e `imageSize=medium` y el backdrop `imageSize=medium`, `edge_inset_x=2` y `edge_inset_y=5`.

El formato TMDb con prefijo `movie-` o `series-` es el exigido por la referencia y por `resolve_tmdb` en el commit revisado; no se envía un número TMDb aislado. IMDb se prefiere para póster y TMDb para backdrop, con fallback al otro tipo. La selección local acepta IDs IMDb `tt` de 5–12 dígitos y IDs TMDb numéricos de 1–12 dígitos, con tipo `movie`, `series` o su alias local `tv` (este último se convierte a `series-`).

`addon/platforms.js` conserva `tmdbId` sin cambiar el ID IMDb que Stremio utiliza para fichas y streams. Cinemeta conserva `moviedb_id`/`tmdb_id` cuando están disponibles. Si no existe un ID compatible, se conserva la imagen original; nunca se interpreta ciegamente un ID IMDb como si fuese numérico TMDb.

**Limitación TMDb-only:** los catálogos y las fichas que ya tienen metadata base con `tmdbId`, `moviedb_id` o `tmdb_id` sí pueden generar el backdrop TMDb. Una petición `/meta/.../tmdb:{id}.json` sin IMDb ni metadata base suficiente puede devolver `meta: null`; Magnetar no inventa un nombre ni una carátula original para ocultarlo. La admisión de entradas que sólo tienen TMDb sigue siendo parcial.

## Qué parámetros oficiales no exponen Magnetar

La API oficial también admite TVDB, logos y episodios, además de `lang`, `imageSize`, `image_source`, `font_size`, `badge_direction`, `textless`, `fit`, `split`, `edge_inset_x`, `edge_inset_y`, `blur` y `fallback`. **Magnetar no los expone en el token**; el builder sí fija los del diseño curado (`fit`, `imageSize`, `font_size`, insets de backdrop) para que la URL no dependa de la configuración cambiante del operador público. En particular:

- No envía `badge_direction`; se conserva el valor configurado en la instancia para ese tipo de imagen.
- No envía `image_source`, `lang`, `textless` ni `split` en el addon; esos ajustes públicos pueden cambiar el arte aunque la URL de Magnetar no cambie. La ficha web sí pide `lang=es` en el póster y `imageSize=small` en el backdrop (ver abajo).
- La preview 2:3/16:9 es una aproximación visual, no una garantía de dimensiones, recorte, dirección o composición píxel a píxel.

## Ficha web (`addon/web-torrents.js`)

La portada comparte las constantes de diseño con el addon, pero con dos adaptaciones a su tarjeta: el backdrop se pide en `small` (1280×720) y con límite de 3 badges —una columna de cinco sería amputada por el `object-fit: cover` de la tarjeta corta— y el póster pide `lang=es` con hasta 5 badges. Las fuentes son fijas en la web: orden `imdb,tmdb,rt,mc,lb` con el resto excluido, en vez del orden público de la instancia (que empezaba en `mal`); el límite de 5 solo aplica al póster, mientras el backdrop conserva el de 3, así que en la práctica solo los tres primeros pueden salir en el fondo. Si la instancia no tiene nota de una fuente para un título, dibuja menos badges: nunca se inventa una puntuación. OpenPosterDB es la fuente principal de póster y fondo; la carátula de MetaHub/TMDb viaja como `posterFallback`/`backdropFallback` y el cliente la usa una sola vez si la imagen de OpenPosterDB no carga, en lugar de quedarse sin carátula ante un 500.

## Fuentes de notas

La API oficial revisada admite exactamente estas diez claves. Magnetar traduce su selección así:

| Magnetar | OpenPosterDB |
| --- | --- |
| `imdb` | `imdb` |
| `tmdb` | `tmdb` |
| `tomatoes` | `rt` |
| `popcorn` | `rta` |
| `metacritic` | `mc` |
| `trakt` | `trakt` |
| `letterboxd` | `lb` |
| `mal` | `mal` |
| `mdblist` | `mdblist` |
| `rogerebert` | `ebert` |

`metacriticuser` y `filmaffinity` **no están entre las claves admitidas** por OpenPosterDB 1.4.1. Siguen disponibles para la información JSON de Magnetar, pero no se inventan como badges.

OpenPosterDB añade después de `ratings_order` las fuentes disponibles no mencionadas, en su orden original. Por eso Magnetar envía también `ratings_exclude` con las claves no seleccionadas. El código oficial descarta exclusiones **antes** de ordenar y aplicar el límite. La disponibilidad de cada nota depende de las credenciales y fuentes configuradas por el operador de la instancia; seleccionar una fuente no garantiza que exista para un título.

La UI exige al menos una fuente compatible cuando el límite es mayor que cero. La selección se serializa también en `displayMode: poster`, aunque la tarjeta JSON esté desactivada, para que el backend conserve su orden y exclusiones en los badges. En tokens manuales con fuentes, pero ninguna compatible, y límite mayor que cero, Magnetar conserva la imagen original en vez de permitir que el proveedor rellene con fuentes no deseadas; una lista `sources: []` explícitamente vacía invalida el token.

### Qué significa realmente `ratingsLimit: 0`

- La UI permite no seleccionar fuentes compatibles y genera una URL sin badges.
- En el código oficial, límite 0 devuelve una lista de badges vacía y omite `fetch_ratings` (OMDb, MDBList, Trakt y la consulta de voto TMDb).
- **No omite la resolución del ID ni la descarga/generación del arte.** Las llamadas TMDb de resolución y las de imagen pueden seguir ocurriendo.
- Por tanto, un HTTP 500 con `ratings_limit=0` no demuestra que los badges sean la causa. Tampoco implica que la petición sea offline o que no dependa de terceros.
- El contenido exacto de `ratings_order`/`ratings_exclude` es irrelevante para el número de badges cuando el límite es 0; no debe interpretarse como una garantía adicional de privacidad.

OpenPosterDB es un proveedor de imágenes, **no** un sustituto de `ratings.publicAggregator` ni del JSON local/agregador de la ficha.

## Privacidad, términos y licencias

### Carga directa y datos expuestos

Magnetar **no actúa como proxy de las imágenes de OpenPosterDB**. El addon entrega una URL y es el navegador o cliente quien hace el `GET` directamente contra `openposterdb.com`. Esa petición contiene la clave pública, el ID IMDb/TMDb y las opciones en la URL; el proveedor y sus proxies/CDN pueden recibir la IP del cliente, user agent, título solicitado y momento de acceso. No se ha verificado su registro o retención.

`ratings.offline: true` impide que Magnetar genere URLs de OpenPosterDB, BetterPosters o RPDB, incluso en tokens antiguos. No convierte en anónimas las imágenes originales de Cinemeta/TMDb ni detiene catálogos, torrents o HLS configurados independientemente.

### Términos de la instancia pública

Se revisó [`https://openposterdb.com/legal`](https://openposterdb.com/legal), cuyo texto indica última actualización el **17 de marzo de 2026**. Entre otras condiciones, establece:

- servicio «as is», ratings de terceros no verificados y ausencia de afiliación con los proveedores;
- propiedad de imágenes, metadata, iconos y marcas por sus respectivos titulares;
- instancia pública sujeta a límites, restricciones o caídas sin aviso, **sin garantía de disponibilidad, uptime o retención de datos**;
- prohibición de scraping automatizado, uso excesivo y **redistribución comercial de la salida sin permiso**.

Es un resumen informativo; el texto enlazado prevalece. Antes de activar públicamente el proveedor o redistribuir sus imágenes en un producto/servicio comercial debe revisarse ese permiso y los términos de TMDB, Fanart.tv, MDBList, OMDb y demás fuentes aplicables.

`/privacy` y `/terms` devolvieron 404 durante la revisión; no se encontró allí una política de privacidad independiente. `/legal` tampoco detalla registro, retención o tratamiento de IP. Esto no prueba que no exista otra página legal, sólo que esas URLs no la aportan.

El código de referencia aplica rate limiting por prefijo de clave e IP: en este commit, las rutas de imagen usan una recarga de 200 ms con ráfaga 240, y `isValid` una de 100 ms con ráfaga 30. **No se verificaron los límites efectivos de la instancia pública ni se autoriza a consumir esa ráfaga**; los términos exigen además un uso razonable.

### Licencias

La licencia MIT de la raíz cubre el software y la documentación incluidos en el repositorio bajo sus términos; no convierte en libres las carátulas, backdrops, metadata, notas, logos o marcas de terceros. El propio proyecto declara que usa la API de TMDB sin estar endorsado o certificado por TMDB. También incluye `scripts/IMDB-LICENSE` para `title.basics.tsv`, el dataset que `scripts/seed.sh` usa para desarrollo con condiciones no comerciales; no es la licencia de las imágenes de ejemplo ni de todo el servicio. Cada fuente y uso debe revisarse por separado.

## Fallbacks de Magnetar

En el servicio, `fallback=true` se acepta por compatibilidad con RPDB, pero **no tiene efecto** en el commit revisado. OpenPosterDB aplica su propia cadena de arte —TMDB/Fanart.tv según `image_source` y disponibilidad— en lugar del placeholder 1×1 de RPDB. Magnetar no envía `fallback` ni `image_source`, así que hereda esa configuración de la instancia; esta cadena upstream tampoco repara un HTTP 500.

Se conservan las metas originales cuando:

- `displayMode: info` o proveedor `none`;
- `ratings.offline: true`;
- faltan IDs compatibles;
- no hay fuentes compatibles con límite mayor que cero;
- los backdrops están desactivados o no tienen ID compatible.

**No hay fallback automático ante HTTP 500, 404, timeout o rate limiting del proveedor.** Magnetar no descarga la imagen para comprobarla antes de devolver la URL. Si el cliente no puede cargarla, puede mostrar una imagen rota o un error en lugar de la carátula. La preview sí puede detectar el error de su propia petición y volver al arte local, pero eso no repara ni sustituye la imagen en Stremio/Nuvio/WuPlay.

## Vista previa del configurador

`public/js/config-poster-studio.js` y `public/css/config-poster-studio.css` implementan interruptores independientes Información/Póster, los controles allowlistados, vistas Póster/Backdrop/Ficha y arte ficticio local en `public/images/studio-poster.jpg` y `studio-backdrop.jpg`.

Mover los controles del estudio no contacta con OpenPosterDB y devuelve cualquier imagen real a la simulación. Sólo **«Cargar imagen real»** asigna una URL externa a un `img`, usando `tt0133093` o `movie-603` como demostración. Un error o timeout de 12 segundos restaura el arte local y muestra el fallo; no invalida el enlace del addon. La interfaz se traduce en ES/EN/PT/FR e incluye foco visible, movimiento reducido y objetivos táctiles de 44 px.

## Verificación y fuentes revisadas

- `test/openposterdb.test.js`: allowlist, conjunto exacto de query params, URLs, fuentes, IDs, offline y fichas.
- `test/presentation-mode.test.js`: modos y recorrido HTTP de manifiesto, catálogo, meta y streams **con respuestas simuladas**.
- `test/poster-studio-ui.test.js`: serialización/restauración, legacy, preview real/error, fuentes, límite cero, offline y ES/EN/PT/FR.
- Suite completa: **1075/1075** en la ejecución de esta fase; `node scripts/beamup-check.js --offline` y `git diff --check` superados.
- Smoke local: HTML/JS/CSS/JPG y salud HTTP 200; manifiestos `info`/`poster`/`both` y rechazo 400 de un modo inválido.

Fuentes oficiales usadas para esta revisión:

- [API Reference en `5b19cba`](https://github.com/PNRxA/openposterdb/blob/5b19cba8090f85da97992920b6044702fe7b6da9/docs/api.md) y [ejemplos para media servers](https://github.com/PNRxA/openposterdb/blob/5b19cba8090f85da97992920b6044702fe7b6da9/docs/media-servers.md).
- [`ratings.rs`](https://github.com/PNRxA/openposterdb/blob/5b19cba8090f85da97992920b6044702fe7b6da9/api/src/services/ratings.rs), [`image.rs`](https://github.com/PNRxA/openposterdb/blob/5b19cba8090f85da97992920b6044702fe7b6da9/api/src/handlers/image.rs) y [`serve.rs`](https://github.com/PNRxA/openposterdb/blob/5b19cba8090f85da97992920b6044702fe7b6da9/api/src/image/serve.rs) para fuentes, overrides y límite 0.
- [`routes/image.rs`](https://github.com/PNRxA/openposterdb/blob/5b19cba8090f85da97992920b6044702fe7b6da9/api/src/routes/image.rs) para el rate limiting de referencia.
- [Settings públicos](https://openposterdb.com/api/free-key/settings), [validación de clave](https://openposterdb.com/t0-free-rpdb/isValid) y [términos públicos](https://openposterdb.com/legal).

Quedan pendientes el render alojado real, la validación visual en clientes y la confirmación de que el uso previsto cumple los términos del servicio y de cada fuente.
