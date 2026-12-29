# Aportar torrents a UMBRA

> **La ruta vigente es la API JSON del asistente**, no un formulario HTML:
> ver [umbra-api.md](umbra-api.md) y `scripts/umbra-aportar-api.js`. Este
> documento describe el motor de formularios clásico (`scripts/umbra-aportar.js`),
> que sigue sirviendo de respaldo y de herramienta de introspección.

[UMBRA](https://umbra-lat.org) es un tracker privado de cine, series y anime en
latino: todo su contenido está detrás del login y **no publica API ni
documentación de su formulario de aporte**. Esta integración no es una API
oficial: entra con la sesión del operador, lee la página de aporte real, rellena
su formulario HTML y envía el POST. Si el sitio cambia el formulario, el job
sigue siendo útil porque genera un informe con lo que encontró y con lo que no
supo mapear.

El addon desplegado **no participa**: no hay endpoint web, no se guarda ninguna
cookie en el servidor. La sesión vive en el secreto `UMBRA_COOKIE` de GitHub
Actions y, si UMBRA cambia su identificador, en la caché de Actions, cifrada con
una clave que sale de ese secreto. Si además están los secretos `UMBRA_USUARIO` y
`UMBRA_CLAVE`, el bot **inicia sesión solo** cuando la cookie caduca y guarda la
nueva (ver [renovación con la cuenta](#renovación-automática-con-la-cuenta-30-de-diciembre-de-2026)).

> Publica únicamente contenido del que tengas derecho a compartir y respeta las
> normas del tracker (categorías, títulos, duplicados, ratio). El aporte queda a
> nombre de **tu** cuenta y las consecuencias de un envío incorrecto también.

## Requisitos

- Cuenta en UMBRA con permiso para aportar.
- Un secreto de repositorio llamado exactamente **`UMBRA_COOKIE`**
  (Settings → Secrets and variables → Actions → New repository secret).
- Opcionales, para que el bot renueve la sesión sin ti: **`UMBRA_USUARIO`** y
  **`UMBRA_CLAVE`**, los de esa misma cuenta.
- Opcional: **`TMDB_READ_ACCESS_TOKEN`** (o `TMDB_API_KEY`) como *secreto* —no
  como variable del repositorio, que es pública— para fichas completas y para
  poder pedir un título solo con su ID de TMDb. El barrido de años y los
  catálogos de Cinemeta no la necesitan.
- Opcionalmente, variables de repositorio `UMBRA_BASE_URL` y
  `UMBRA_APORTAR_PATH` si el sitio cambia de dominio o de ruta.

### Cómo copiar la cookie (tres formatos válidos)

El secreto `UMBRA_COOKIE` acepta **cualquiera de los tres formatos** y los
detecta solo; no hay que convertirlos a mano:

| Formato | Aspecto | Cómo se obtiene |
| --- | --- | --- |
| **Cabecera** (recomendado) | `nombre=valor; nombre2=valor2` en una línea | DevTools → **Network** → cualquier petición al sitio → **Request Headers** → `Cookie:` |
| **JSON** | `[{"name":"…","value":"…","domain":".umbra-lat.org","expirationDate":…}]` o `{"cookies":[…]}` | Extensiones tipo EditThisCookie / Cookie-Editor → *Export* → JSON |
| **Netscape** | `cookies.txt` con líneas `dominio ⇥ flag ⇥ / ⇥ secure ⇥ caducidad ⇥ nombre ⇥ valor` | Exportación de curl/yt-dlp (`# Netscape HTTP Cookie File`), también con `#HttpOnly_` |

1. Inicia sesión en `https://umbra-lat.org` en una ventana de **incógnito**.
2. Copia la cookie en cualquiera de esos formatos.
3. Pégala en el secreto `UMBRA_COOKIE`. No la pegues en issues, PRs, capturas
   ni en el chat: es una credencial de sesión completa.
4. Cierra la ventana **sin cerrar sesión**: así esa sesión queda solo para el job.

Con JSON o Netscape el script **filtra por dominio**: solo viajan las cookies
cuyo `domain` corresponde a `umbra-lat.org` y se descartan las caducadas
(fecha de expiración pasada). El informe indica el formato, cuántas cookies se
usaron y cuántas se descartaron, con el nombre de cada una (nunca el valor).

La cookie deja de valer si cierras sesión o a los **7 días** como máximo. El
informe avisa cuando lleva unos cinco días y medio en uso. El sitio
cambia además su identificador cada cierto tiempo ([página de cookies de
UMBRA](https://umbra-lat.org/legal/cookies)): si pasa durante una tanda, el bot
guarda el nuevo para la siguiente (`addon/umbra-sesion.js`); si pasa mientras la
usas en el navegador, el bot se queda fuera, y por eso conviene la ventana aparte. Si el
job responde «la cookie no tiene sesión activa», vuelve a copiarla y actualiza el
secreto. Para invalidarla, cierra sesión en el sitio.

Con la cuenta configurada (siguiente apartado) ya no hace falta copiarla cada
semana: el bot entra solo cuando hace falta.

### Renovación automática con la cuenta (30 de diciembre de 2026)

Hasta ahora, cuando la sesión moría de verdad (7 días, o al cerrarla desde otro
sitio), el aportador solo podía avisar y esperar a que alguien copiara otra
cookie. Ahora, si existen los secretos **`UMBRA_USUARIO`** y **`UMBRA_CLAVE`**:

1. Al fallar `/aportar` o `/api/sesion`, se abre la pantalla de acceso
   (`UMBRA_LOGIN_PATH` o `/acceso`, `/login`, `/entrar`…).
2. Se lee su `<form>` real con el mismo lector que el resto del aportador: no se
   adivina el endpoint ni los nombres de los campos.
3. Se rellenan usuario y contraseña conservando todos los campos ocultos (CSRF)
   y se envía el `POST`.
4. Se adoptan las cookies nuevas —también las que vienen en la redirección, que
   es donde suele llegar la de sesión—, se guardan cifradas en `.umbra-sesion.json`
   y se confirma contra `/api/sesion`.
5. La tanda se repite una sola vez con la cookie nueva y sigue donde estaba.

Se usa en el aportador (tanda automática y manual) y en el barrido de borradores.
Si el acceso no es posible, el informe lo dice y se sigue con la cookie de
`UMBRA_COOKIE`, sin reintentar en cada título:

| Motivo | Qué significa |
| --- | --- |
| `sin_credenciales` | Faltan `UMBRA_USUARIO` o `UMBRA_CLAVE`; se comporta como antes |
| `sin_formulario` | La página de acceso no trae un formulario reconocible (¿cambió el sitio?) |
| `captcha` | El acceso pide captcha o Cloudflare Turnstile: no se resuelve por código |
| `credenciales_rechazadas` | El sitio devolvió la pantalla de acceso: revisa usuario y contraseña |
| `redireccion_externa` | El formulario o el `POST` apuntan a otro origen: no se envían credenciales |
| `red` | No se pudo hablar con el sitio |

Lo que **no** hace: no guarda ni escribe la contraseña en ningún sitio (viaja en
el cuerpo del `POST` y se oculta en los logs), no toca el secreto del repositorio,
no resuelve captchas ni códigos de doble factor, y no envía credenciales fuera de
`UMBRA_BASE_URL`. El informe solo lleva ruta, nombres de campo, número de
peticiones y una huella de la cookie nueva.

## Los tres modos

El workflow `Aportar torrents a UMBRA` (`.github/workflows/aportar-umbra.yml`)
no pide datos: **Actions → Aportar torrents a UMBRA → Run workflow** y ya está.
Corre por su cuenta **cada 3 horas** (00, 03, 06… 21 UTC) en modo `auto`, que
elige los títulos de los catálogos populares y crea **borradores** sin publicar.
Para pedir un título puntual está el workflow aparte
«Aportar un título concreto (manual)».

Cada tanda se corta a los **150 minutos** (`UMBRA_TIEMPO_MAX_MIN`) para que
termine antes del siguiente disparo; el grupo de concurrencia `umbra-aportar`
garantiza que nunca hay dos tandas a la vez.

**Coste.** El repositorio es **público**, y en los repos públicos los runners
estándar de GitHub (`ubuntu-latest`) son gratuitos e ilimitados: ocho tandas al
día no gastan minutos ni se facturan ([facturación de
Actions](https://docs.github.com/en/billing/concepts/product-billing/github-actions)).
Lo que sí conviene saber:

- Una tanda real dura unos **17–20 min** (medido en los últimos runs), no los
  150 del tope: el corte por tiempo es el seguro, no lo normal.
- La cuota de minutos solo existe en repos **privados**: 2.000 min/mes en Free
  ($12) y 3.000 en Pro/Team ($18). A $0,006/min, ocho tandas de 20 min
  (~4.800 min/mes) se pasarían de la cuota por unos **17 $/mes**. Si algún día el
  repositorio pasa a privado: vuelve a dos tandas al día (~1.200 min/mes, cabe en
  Free) o usa un runner propio, que también es gratis en privado.
- Límites que no se pagan pero se notan: un job no puede pasar de **6 h**, hay
  **20 jobs a la vez** como máximo, el cron más frecuente que admite GitHub es
  de **5 min** y el disparo puede retrasarse unos minutos si hay carga.
- GitHub **desactiva los `schedule` de un repositorio público tras 60 días sin
  actividad** (los runs programados no cuentan como actividad; sí un push). Si
  el bot va a estar solo, conviene tocar el repositorio de vez en cuando.
- Caché y artefactos: 10 GB de caché por repositorio y 500 MB de artefactos
  (el informe se guarda 14 días); cada entrada de caché aquí pesa unos pocos KB. Si UMBRA declara el cupo agotado o
pide esperar tras un `429`, la tanda siguiente se salta sola sin gastar una
petición (`UMBRA_RESPETAR_CUPO=1`).

Los modos disponibles (por variable del repositorio `UMBRA_MODO`):

| Modo | Toca el sitio | Envía aportes | Para qué sirve |
| --- | --- | --- | --- |
| `descubrir` | Solo lee la página de aporte | No | Ver el formulario real: `action`, enctype, campos, CSRF y qué se mapea |
| `simulacro` | Solo lee la página de aporte | No | Buscar el título, elegir el mejor torrent y ver exactamente qué se enviaría |
| `publicar` | Sí | Sí | Enviar el aporte con la cookie del secreto |

Siempre se publica un artefacto **`umbra-aportar-report`** (14 días) con el
informe JSON. En el resumen del job queda una tabla con el estado de cada
aporte.

Equivalente local (con `UMBRA_COOKIE` en el entorno, nunca en un archivo):

```bash
UMBRA_COOKIE='…' UMBRA_MODO=descubrir node scripts/umbra-aportar.js
UMBRA_COOKIE='…' UMBRA_MODO=simulacro UMBRA_TITULO='Dune 2021' node scripts/umbra-aportar.js
UMBRA_COOKIE='…' UMBRA_MODO=publicar  UMBRA_TITULO='Dune 2021' UMBRA_IDIOMAS=latino node scripts/umbra-aportar.js
```

## Rutas de la API desde los bundles públicos

El aporte no se envía por HTML: `/aportar` es un asistente en JavaScript que
habla con `/api/aportes/…` en JSON. Los nombres de esas rutas están escritos en
los bundles de `/static/`, que no piden sesión, así que la sonda los lee y
publica la lista en `rutas_api` (con el método HTTP que rodea a cada ruta y en
qué archivo aparece). No guarda el contenido de los bundles ni envía la cookie:
son archivos públicos.

Variables: `UMBRA_BUNDLES` (lista separada por comas para sustituir la de por
defecto) y `UMBRA_SALTAR_BUNDLES=1` (omitir el escaneo). Las rutas marcadas con
`envio: true` son las candidatas a crear o enviar un aporte.

## Qué hace `descubrir`

1. Pide las rutas candidatas (`/aportar`, `/aporte`, `/subir`, `/upload`,
   `/nuevo`, la portada) hasta encontrar un formulario `POST` con pinta de
   aporte. Si la respuesta es la pantalla de acceso, se detiene y lo dice.
   Solo se piden y se siguen URLs del mismo origen configurado: la cookie nunca
   se envía a otro host, aunque un enlace lo parezca.
2. Extrae `action`, `method`, `enctype`, los campos visibles, los ocultos
   (CSRF) y las opciones de cada `select`; el `input file` se marca aparte. El
   token CSRF se envía además en la cabecera `X-CSRF-TOKEN`, venga de
   `<meta name="csrf-token">` o de un campo oculto (`csrf_token`, `_token`,
   `authenticity_token`), que es como lo espera esta app (y `X-XSRF-TOKEN` si la
   cookie trae `XSRF-TOKEN`).
3. Comprueba la sesión con las señales de la app (`body[data-authenticated]`,
   el formulario `action="/salir"`, los enlaces `/perfil`) y las resume en
   `descubrimiento.sesion`. Un campo de contraseña en una página ya autenticada
   es un cambio de contraseña, no la pantalla de acceso.
4. Lista las fichas del catálogo que enlaza la página
   (`descubrimiento.titulos`, rutas `/titulo/<slug>`), útiles para asociar el
   aporte a un título existente.
5. Rellena un plan de ejemplo con sinónimos (`nombre`, `titulo`, `release`,
   `sinopsis`, `categoria`, `magnet`, `url_imdb`, `temporada`…) y deja en
   `sin_mapear` los campos obligatorios que no reconoce.

Si `sin_mapear` no está vacío, el informe trae el nombre exacto del campo: con
ese dato se añade el sinónimo en `addon/umbra-aportar.js` o se usa
`UMBRA_CATEGORIA` para los `select`. No hace falta reescribir el formulario.

## Cómo elige el torrent

La búsqueda usa el mismo motor que el buscador de la web
(`searchWebTorrents`): resuelve el título en Cinemeta, valida título, año y
episodio de cada release y descarta las obras que solo se parecen. Después:

**No hereda la política strict de la web pública.** Umbra llama al motor interno
sin `strictSpanish`; por eso puede pedir `unknown` de forma explícita. La web
siempre activa `strictSpanish` y separa su caché con `spanish-strict`.

- **Idioma**: por defecto exige **castellano, español latino o español**
  (`UMBRA_IDIOMAS=castellano,latino,espanol`) y descarta los releases que
  declaran otro idioma. Los que **no declaran idioma** también quedan fuera,
  salvo `UMBRA_PERMITIR_SIN_IDIOMA=1`. Las marcas genéricas (`Multi Audio`,
  `Multi idioma`) cuentan como idioma no declarado, no como extranjero. Los
  idiomas pedidos se pasan al buscador, así que un release solo en inglés nunca
  llega al ranking. Con el **modo estricto** (`UMBRA_SOLO_ESPANOL=1`, por
  defecto) ni siquiera un `UMBRA_IDIOMAS` vacío deja pasar audio que declare
  otro idioma sin español: se descarta con motivo `audio no español (…)`, y
  antes de enviar se comprueba el audio real con RemuxDB/TorrentClaw cuando
  están activos.
- **Calidades**: `UMBRA_CALIDADES` (por defecto **todas**: `2160p,1080p,720p,other`,
  donde `other` incluye 480p, SD, DVD/HDTV, etc.).
- **Semillas**: `UMBRA_MIN_SEEDERS` (3 por defecto). Los resultados sin dato de
  semillas se descartan salvo `UMBRA_PERMITIR_SIN_SEEDERS=1`.
- **Descarte exhaustivo**: no hay tres pasadas fijas. Se evalúa **todas las
  combinaciones** de los filtros relajables (idioma × calidad × semillas: 27 con
  el modo estricto) sobre los torrents de la tanda, se cuenta cuántos aceptaría
  cada una y la escalera de pasadas sale de las que de verdad aceptarían alguno
  (`addon/umbra-descarte.js`). Cada torrent descartado arrastra **todos** sus
  motivos, no solo el primero, y el informe (`report.torrent.rechazos`) guarda la
  combinación pedida, la mejor posible y el recuento por motivo. El mensaje de
  «ningún torrent encaja» dice qué bloquea y cuántos: «3 sin el español
  declarado · 2 sin seeders suficientes».
- **Duplicados**: un solo torrent por info-hash dentro de la misma búsqueda.
- **Solo español por defecto**: si al buscar no queda ningún release en
  castellano/latino/español, el job lo dice y, si la causa es que no declaran
  idioma, sugiere `UMBRA_PERMITIR_SIN_IDIOMA=1`.
- **Orden**: semillas, calidad, tamaño. Se aportan como máximo
  `UMBRA_MAX_APORTES` (1–3) por ejecución.
- `UMBRA_PROVEEDORES` limita el conjunto de fuentes (por defecto, todas las
  torrent del servidor; las fuentes abiertas tipo Internet Archive no entran).

### Fuentes: los doce addons de Stremio

Además de las webs e índices propios, la búsqueda consulta **doce addons de
Stremio** por IMDb (`GET {base}/stream/{movie|series}/{tt…}.json`): Torrentio,
Peerflix, TorrentsDB, FreeClaw, Magnetio, Comet, MediaFusion, LatinoBox,
TorrentClaw, Meteor, Spanish Streams y StremThru Torz. Cada uno tiene su propia
puerta (caché de 15 min, ritmo de 1,5 s y 150 peticiones/h) y su URL se cambia
con `<FUENTE>_BASE_URL`; el valor `off` lo apaga. Algunos llevan el perfil en la
ruta (`MAGNETIO_BASE_URL`, `LATINOBOX_BASE_URL`, `METEOR_BASE_URL`,
`STREMTHRU_BASE_URL`): si su dueño regenera el perfil, hay que fijar el nuevo.

Un addon sin perfil no responde «cero resultados», sino un **aviso** («no debrid
service is configured», «cuenta suspendida»…) sin ningún info-hash. Eso se
detecta como fuente no disponible (`UPSTREAM_UNCONFIGURED` en el informe), no
como búsqueda vacía, y dos fallos seguidos la dejan en enfriamiento (10 min, 20,
40, 60) el resto de la ejecución: no cuesta una petición por título. Se recupera
sola en la tanda siguiente si el dueño arregla el perfil.

Para ver el estado real de cada uno:

```bash
node scripts/umbra-doctor.js --profundo   # manifiesto + un título canario por addon
```

Sin `--profundo` solo se pide el manifiesto (barato); con él se comprueba que de
verdad devuelven torrents con info-hash.

Si el nombre coincide con varias obras, el job **no elige una en silencio**:
falla, lista las candidatas y pide `UMBRA_ANIO` o `UMBRA_IMDB`.

### Series cortas y largas

De una serie nueva se aporta primero el 1x01. En las tandas siguientes sigue con
los episodios ya estrenados que faltan, según Cinemeta: hasta 10 por serie
(`UMBRA_EPISODIOS`), alternados con los títulos nuevos y hasta la mitad de la tanda
si hay suficientes. Primero va la serie que hace más que no se toca.

- Con un pack se dan por hechos todos los episodios que trae.
- Tres episodios seguidos sin release en español dejan la serie hasta la tanda
  siguiente; esos episodios se reintentan pasados unos días.
- Lo aportado se apunta en `series`, dentro de `.umbra-estado.json`. Las series de
  antes de esta cuenta se retoman en el 1x02.
- Se descartan los releases de otra serie: un título más largo («Dragon Ball Super»
  por «Dragon Ball») o un año que no es el de la serie ni el del episodio.

## Qué se envía

| Campo del sitio | Origen |
| --- | --- |
| nombre / title / release | Nombre del release del torrent elegido |
| sinopsis / descripción | Sinopsis de Cinemeta + ficha técnica (calidad, audio, tamaño, fuente, info-hash, IMDb/TMDb, release) |
| categoría | `UMBRA_CATEGORIA`; vacío = la opción preseleccionada del formulario |
| magnet | Magnet reconstruido con trackers públicos |
| imdb / tmdb | Solo el ID, o el enlace completo si el campo se llama `url_*`/`enlace_*` |
| año, temporada, episodio | Ficha de Cinemeta y parámetros del job |
| póster | Póster de Cinemeta (HTTPS) |
| archivo `.torrent` | Solo si el formulario tiene `input file` |

El `.torrent` se descarga de cachés públicas (`itorrents.org`,
`itorrents.net`) y **se valida con `parseTorrent`**: si el info-hash calculado
no coincide con el elegido, se descarta esa caché y se prueba la siguiente. Se
puede fijar otra plantilla con `UMBRA_TORRENT_CACHE`, por ejemplo
`https://mi-cache.example/torrent/{HASH}.torrent`, y desactivar el adjunto con
`UMBRA_ADJUNTAR_TORRENT=0`. Si el formulario exige archivo, no se pudo bajar y
no hay campo de magnet, ese aporte se omite y queda anotado (no se inventa un
torrent).

### Control de errores

`addon/umbra-resiliencia.js` clasifica cada fallo (`red`, `timeout`, `sitio`,
`sesion`, `cupo`, `validacion`, `duplicado`, `upstream`, `desconocido`) y decide:

- **Reintentar** solo lo repetible —consultar, crear borrador con `request_key`,
  enviar— con espera exponencial y desfase aleatorio. Un `400` de validación no
  se repite: se corrige (abajo) o se informa.
- **Cortar la tanda** con sesión caducada, cupo agotado o presupuesto de fallos
  consumido, en vez de encadenar timeouts de 180 s hasta el final del cron.
- **Enviar sin perder el aporte** cuando el sitio rechaza un valor técnico
  (`dynamic_range`, `video_codec`, `Idioma`…): se rebaja ese campo a `unknown`,
  se veta para el resto de la tanda y se reintenta. El informe anota
  `rebajados: [{campo, antes}]`, así que el hueco queda declarado y no silenciado.
- **No confundir un `409` con un duplicado**: antes de borrar nada se relee el
  borrador; si ya estaba enviado, cuenta como enviado.
- **Resumir** los fallos en `report.errores` (`por_clase` + muestra) y en un aviso
  de la tanda: «3 fallo(s): fallo de red 2 · error del sitio 1».

### Vocabulario técnico

Antes de crear el borrador, `addon/umbra-tecnica.js` deja `technical` dentro del
vocabulario cerrado del sitio. Lo que leyó el sitio (`technical_labels`) manda y
no se toca; lo deducido del nombre solo se manda si se traduce a un valor
inequívoco (`x265` → `HEVC`, `mkv` → `MKV`, `ddp` → `EAC3`). Lo ambiguo
(`DV.HDR10+`, `HDR` a secas, `HLG`, `XviD`, `Atmos`, `9` bits) va como `unknown`
y queda dicho en el informe: es la causa de los `400` de `dynamic_range` y
`video_codec` que perdían aportes.

## Variables

| Variable | Defecto | Efecto |
| --- | --- | --- |
| `UMBRA_COOKIE` / `UMBRA_COOKIE_FILE` | — | **Obligatoria.** Sesión del sitio en formato cabecera, JSON o Netscape (secreto del workflow o archivo local con permisos `0600`) |
| `UMBRA_SESION` | — | Archivo donde se guarda, cifrada, la sesión que UMBRA renueva; sin él no se guarda |
| `UMBRA_USUARIO` / `UMBRA_CLAVE` | — | Cuenta de UMBRA para renovar la cookie cuando la sesión caduca (secretos; sin las dos no se intenta) |
| `UMBRA_LOGIN_PATH` | `/acceso` y otras | Ruta de la pantalla de acceso, si el sitio la cambia |
| `UMBRA_MODO` | `descubrir` | `descubrir`, `simulacro` o `publicar` |
| `UMBRA_BASE_URL` | `https://umbra-lat.org` | Origen HTTPS, sin credenciales, rutas ni parámetros |
| `UMBRA_APORTAR_PATH` | rutas candidatas | Ruta de la página de aporte (p. ej. `/aportar`) |
| `UMBRA_TITULO` | — | Nombre a buscar; puede incluir el año (`Dune 2021`) |
| `UMBRA_ANIO` | — | Año exacto para desambiguar |
| `UMBRA_TIPO` | `auto` | `movie`, `series` o `auto` |
| `UMBRA_IMDB` / `UMBRA_TMDB` | — | IDs para resolver la obra sin ambigüedad |
| `UMBRA_TEMPORADA` / `UMBRA_EPISODIO` | `1` | Solo series; `UMBRA_EPISODIO` admite también `2x05` |
| `UMBRA_EPISODIOS` | `10` en el workflow | Episodios por serie empezada y tanda; `0` se queda en el 1x01 |
| `UMBRA_CALIDADES` | `2160p,1080p,720p,other` | Calidades aceptadas (`other` = 480p/SD/DVD/HDTV) |
| `UMBRA_IDIOMAS` | `castellano,latino,espanol` | Audio exigido; se pasa al buscador del addon |
| `UMBRA_PERMITIR_SIN_IDIOMA` | `0` | `1` acepta releases que no declaran idioma |
| `UMBRA_SOLO_ESPANOL` | `1` | Modo estricto: nada con audio no español se aporta (`0` lo relaja) |
| `UMBRA_PURGAR_NO_ESPANOL` | `1` en workflows (`0` suelto) | `1` **borra** borradores existentes con audio confirmado no español (solo en el aportador de la API) |
| `UMBRA_BORRAR_DUPLICADOS` | `1` en workflows (`0` suelto) | `1` **borra** el borrador cuando UMBRA responde que ya tiene ese aporte (solo en el aportador de la API) |
| `UMBRA_RESPETAR_CUPO` | `1` | Salta la tanda si sigue vigente la espera `Retry-After` de un `429` previo o el cupo que declaró el sitio |
| `UMBRA_RESERVA_CUPO` | 10 % | Llamadas del cupo declarado que la tanda no gasta nunca (mínimo 5) |
| `UMBRA_MIN_SEEDERS` | `3` | Semillas mínimas |
| `UMBRA_PERMITIR_SIN_SEEDERS` | `0` | `1` acepta releases sin dato de semillas |
| `UMBRA_MAX_APORTES` | `1` | 1–3 aportes por ejecución |
| `UMBRA_MAX_ERRORES` | `12` | Fallos de cualquier clase antes de cerrar la tanda en orden |
| `UMBRA_MAX_ERRORES_RED` | `6` | Fallos de red tolerados por tanda (`UMBRA_MAX_ERRORES_TIMEOUT`, `5`, para los tiempos agotados) |
| `UMBRA_CATEGORIA` | vacío | Valor de la categoría del sitio |
| `UMBRA_DESCRIPCION` | vacío | Texto que se antepone a la sinopsis |
| `UMBRA_PROVEEDORES` | todas | Lista separada por comas de proveedores del addon |
| `UMBRA_ANIOS_POR_TANDA` | `3` | Años antiguos que barre el descubrimiento en cada tanda (`0` lo apaga) |
| `TMDB_READ_ACCESS_TOKEN` / `TMDB_API_KEY` | — | Opcional (secreto): fichas completas y traducción entre ID de TMDb e IMDb. El barrido de años no la necesita |
| `UMBRA_ADJUNTAR_TORRENT` | `1` | `0` no descarga ni adjunta el `.torrent` |
| `UMBRA_TORRENT_CACHE` | cachés públicas | Plantilla con `{HASH}` para bajar el `.torrent` |
| `UMBRA_REPORT_PATH` | `umbra-aportar-report.json` | Ruta del informe |
| `UMBRA_REQUIRE_RESULTS` | `1` | `0` no falla el job en `publicar` si no hay resultados |
| `UMBRA_PERMITIR_DESTINO_EXTERNO` | `0` | `1` permite enviar el aporte a un `action` de otro origen (no recomendado: la cookie viajaría fuera del sitio) |
| `UMBRA_USER_AGENT` | UA de Chrome | User-Agent con el que se habla con el sitio; algunos trackers invalidan la sesión si cambia |

## Sonda de estructura (`sonda-umbra.yml`)

Antes del primer aporte conviene ver qué devuelve el sitio. El workflow **Sonda
UMBRA (/aportar)** hace una petición real con la cookie del secreto y publica la
estructura como comentario en el PR de la rama y como artefacto (1 día):

- cadena de redirecciones y URL final (si acaba en `/acceso`, la cookie no vale);
- estado, tipo de contenido, título y si hay token CSRF en `<meta>`;
- formularios con `action`, método, enctype y todos sus campos (los ocultos solo
  como `[oculto]`);
- enlaces de aporte, scripts y sondas a `/` y `/perfil` para distinguir sesión
  caducada de ruta equivocada.

Nunca guarda la cookie, los valores de CSRF ni datos de la cuenta: de cada
cookie solo publica **nombre, longitud y una huella truncada** (SHA-256) para
comparar ejecuciones. Se lanza a mano (`workflow_dispatch`) y con cualquier push
que toque el workflow o su script. Fuera de la rama principal va **sin cookie**: si
el sitio renovara ahí la sesión, el aportador no podría recuperarla.

Equivalente local, útil para comprobar si la sesión funciona desde tu red:

```bash
UMBRA_COOKIE='…' UMBRA_URL='https://umbra-lat.org/aportar' node scripts/umbra-sonda.js
```

El login del sitio está protegido con **Cloudflare Turnstile**, así que no se
automatiza con correo y contraseña: la única credencial admitida es la cookie de
una sesión ya iniciada en el navegador. Si la cookie funciona desde tu red pero
no desde Actions, el tracker está atando la sesión a la IP y el aportador debe
ejecutarse donde esté tu sesión.

## Cómo se interpreta el resultado

Cada aporte del informe termina en uno de estos estados:

- `publicado`: el sitio redirigió a una ficha, la URL final parece una ficha o
  el HTML confirma el aporte.
- `rechazado`: mensaje de duplicado, error de validación o HTTP 4xx/5xx.
- `desconocido`: respuesta 200 sin confirmación. **No se reintenta solo**: un
  segundo envío podría duplicar el aporte. Revisa el sitio antes de relanzar.
- `revisar`: **no se envió** porque el formulario pide campos obligatorios que el
  aportador no sabe rellenar. El informe trae sus nombres exactos.
- `omitido`: no había `.torrent` disponible y el formulario lo exige, o se
  acumularon dos fallos.
- `simulado`: modo `simulacro`, no se envió nada.

El job sale con error (exit 1) si en `publicar` no se publicó ningún aporte.
`UMBRA_REQUIRE_RESULTS=0` convierte la falta de resultados en aviso.

## Seguridad

- La cookie vive **solo** en el secreto `UMBRA_COOKIE`. El workflow la enmascara
  (`::add-mask::`) y el script redacta la cabecera y cada valor en todo lo que
  imprime, en el informe y en el resumen.
- Si pegas un `cookies.txt` o un JSON completo, solo se envían las cookies del
  dominio configurado y las no caducadas; el resto no aparece en la cabecera ni
  en los logs (se listan por nombre).
- Los informes no contienen la cookie ni los tokens CSRF (de los ocultos solo
  se registra el nombre del campo).
- El addon desplegado no sabe nada de UMBRA: no hay ruta HTTP, ni variable de
  entorno del servidor, ni caché compartida.
- La cookie solo se envía al origen `UMBRA_BASE_URL`. Un formulario cuyo
  `action` apunte a otro host se rechaza y queda como `omitido`; solo se permite
  con `UMBRA_PERMITIR_DESTINO_EXTERNO=1`, y entonces conviene saber a quién se le
  entrega la sesión.
- `concurrency: umbra-aportar` evita dos jobs simultáneos con la misma cuenta.
- Los artefactos duran 14 días y son visibles para quien pueda ver las
  ejecuciones del repositorio: contienen títulos, info-hashes y mensajes del
  sitio, no credenciales. En un repositorio público, publica tus aportes a
  sabiendas.

## Límites conocidos

- No hay API: cualquier cambio del formulario (nombres de campo, CSRF en
  cabecera, captcha, verificación en dos pasos) puede requerir una revisión. El
  modo `descubrir` existe para que esa revisión sea barata.
- **No se comprueba si el aporte ya existe**: no se conoce un endpoint de
  búsqueda utilizable desde el script. El sitio lo dirá al enviar y el informe
  recogerá el rechazo.
- Solo se aportan torrents que indexan los proveedores del addon; el workflow no
  acepta un `.torrent` subido a mano (no hay almacenamiento de archivos).
- La Action no puede sembrar el aporte: el ratio y la disponibilidad dependen de
  tu cliente torrent.
- La calidad y la reproducción no se verifican: son las que declara el release. El
  idioma solo se comprueba con la API, y si alguna base conoce ese torrent
  ([cómo](umbra-api.md#idioma-del-audio)).

## Problemas frecuentes

| Síntoma | Causa y solución |
| --- | --- |
| «la cookie no tiene sesión activa» | Sesión caducada. Copia la cookie otra vez y actualiza `UMBRA_COOKIE` |
| «No se encontró un formulario de aporte» | Ruta distinta. Mira el informe (`intentos`) y fija `UMBRA_APORTAR_PATH` o la variable de repositorio |
| `sin_mapear` con nombres de campo | El formulario cambió: añade el sinónimo o pasa `UMBRA_CATEGORIA` |
| `rechazado` por duplicado | Ese torrent ya está publicado; usa otro release |
| `revisar` | El formulario pide un campo obligatorio desconocido: mira `sin_mapear` en el informe |
| «Ninguna cookie del JSON sirve para…» | El export no incluye `umbra-lat.org` o la sesión ya caducó: vuelve a exportar estando logueado |
| «parece JSON pero no se pudo interpretar» | Copia quedó cortada; exporta de nuevo o usa el formato cabecera |
| `omitido` por otro origen | El `action` del formulario no es el sitio configurado; revisa `UMBRA_BASE_URL` |
| `desconocido` | El sitio no confirmó. Revisa el sitio antes de relanzar; no hay reintento automático |
| «Ningún torrent cumple los filtros» | Baja `UMBRA_MIN_SEEDERS`, amplía `UMBRA_CALIDADES` o revisa `UMBRA_IDIOMAS`. El mensaje dice cuántos caen por cada motivo y `report.torrent.rechazos` da la matriz completa con la combinación que los aceptaría |
| «se deja sin declarar y se reintenta» | El sitio rechazó un valor técnico: se rebajó a `unknown` y se reenvió. `report.errores` y `rebajados` dicen qué campo y qué valor |
| «sin .torrent … se usará el magnet» | Las cachés públicas no tenían ese archivo; si el formulario exige archivo, el aporte se omite |

## Verificación

```sh
node --test test/umbra-aportar.test.js
node --test test/docs-accuracy.test.js
```

Las pruebas cubren el parser de formularios, el mapeo por sinónimos, la
redacción de la cookie, el multipart, la clasificación de respuestas, el ranking
de torrents y los tres modos con un `fetch` simulado. **No** acreditan que el
sitio acepte un aporte hoy: eso solo lo confirma una ejecución real en modo
`descubrir` y luego `simulacro`.

## Fuentes de títulos del modo automático (25 de diciembre de 2026)

En `UMBRA_DESCUBRIR=smart` (el valor por defecto) los candidatos salen de dos orígenes, sin lista manual:

- **Cinemeta**: estrenos del año en curso y del anterior, `cm_top`, `cm_featured` y animación.
- **Nuvio** (`catalog.nuvio.tv`): catálogos de tendencias, populares, aclamados y de plataformas (Netflix, Disney+, Prime Video) para películas y series, con el mismo cursor por `skip` que Cinemeta. Solo se usan los títulos con ID de IMDb (`tt…`). Los catálogos se buscan por su ID de origen, porque Nuvio los expone con un ID local derivado.

El modo `clasico` sigue usando solo Cinemeta. Los títulos de Nuvio pasan por las mismas comprobaciones de año, idioma, calidad y seeders que el resto.

### Todos los años, no solo los tops (29 de diciembre de 2026)

Hasta ahora el descubrimiento solo veía lo popular: `cm_top`, `cm_featured`,
animación, los catálogos de Nuvio y los **dos últimos años** de Cinemeta. Una
película de 1994 entraba únicamente si estaba en un top o si alguien la pedía a
mano.

Ahora cada tanda barre además **años antiguos** con el catálogo por año de
Cinemeta (`/year/catalog/{movie|series}/year/genre=<año>.json`, que publica
cualquier año aunque el manifiesto de Stremio solo ofrezca los últimos 30):

- `UMBRA_ANIOS_POR_TANDA` (3 por defecto) decide **cuántos años** se miran por
  tanda; `0` lo apaga y deja el descubrimiento como estaba.
- El rango es `UMBRA_ANIO_MIN`–`UMBRA_ANIO_MAX` (1913–hoy), **sin** los dos
  últimos años, que ya vienen de la fuente «reciente»: no se piden dos veces.
- La rotación va por los cursores que ya existían (`movie:cm_year:<año>`): se
  empieza por los años **nunca visitados**, del más reciente al más antiguo, y
  cuando un año se agota (su página llega vacía) vuelve al final de la cola con
  un ciclo más. Así se recorre todo el rango sin repetir y sin configurar nada.
- Un candidato de año antiguo puntúa por encima de un top genérico (+12) pero
  por debajo de un estreno (+25) y de Torrent-First (+55): sirve para llenar
  huecos, no para adelantar a lo que acaba de salir.

El informe lo deja en `report.auto.anios` (p. ej. `[1994, 1998, 2003]`), lo
imprime en el resumen del PR («Barrido de años antiguos») y cada
petición a Cinemeta **no** gasta cupo de UMBRA. Si quieres recorrer el catálogo
más rápido: sube `UMBRA_ANIOS_POR_TANDA` (cada año son dos peticiones: películas
y series).

### De dónde sale cada torrent (29 de diciembre de 2026)

El informe decía `fuentes: []` en cada aporte: el buscador nunca anotaba **qué**
addon o web había traído el torrent, así que no había forma de saber si Torrentio,
Magnetio o FreeClaw se estaban consultando de verdad (sí se consultaban: los tres
responden, comprobado en vivo el 29-dic-2026 con `tt0133093`).

- Cada torrent lleva ahora su `provider` (el id de la fuente: `torrentio`,
  `magnetio`, `knaben`…) y `providers` con todas las fuentes que devolvieron el
  mismo info-hash. La búsqueda devuelve además `stats.providers` con el recuento.
- El informe los guarda en `fuentes` y el resumen del PR lo resume en dos líneas:
  «Fuentes que dieron los torrents elegidos: torrentio 4 · freeclaw 2» y «Fuentes
  que respondieron con torrents (títulos): torrentio 12 · magnetio 3» — esta
  segunda cuenta lo que devolvió cada fuente **antes** de los filtros de idioma,
  calidad y cupo, que es lo que distingue «no la consulté» de «la consulté y no
  trajo nada que sirviera».
- **Magnetio** fija el español en el propio perfil (`languages=es`) y su servidor
  filtra por audio, pero sus `streams` no lo repiten en el nombre: el filtro
  estricto los descartaba como «idioma sin etiqueta» y la fuente parecía muda.
  Ahora sus torrents se marcan como «🌐 Español (perfil del addon)» y con
  `perfilEspanol: true`. La marca no inventa una variante: `audioTracksFrom` sigue
  dejando el audio en `unknown`, `idiomaClaro` es falso (español sin
  latino/castellano) y por eso la verificación real (RemuxDB/TorrentClaw/pistas)
  se intenta siempre; el aporte queda con el aviso de escuchar y elegir variante,
  y el informe escribe «idioma según perfil del addon», no «según nombre».
- Con un `MAGNETIO_BASE_URL` propio **sin** `languages=es` no se marca nada: sin
  perfil que declare español no hay nada que dar por dicho.

### Títulos en español cuando IMDb y Wikidata fallan (29 de diciembre de 2026)

El emparejamiento acepta releases con el título localizado («Matrix.1999…Dual-Latino-Castellano»)
solo si conoce ese título. Los alias salían de IMDb (`/releaseinfo/`) y, si fallaba, de
Wikidata; en los runners de Actions IMDb suele contestar con su comprobación (202, sin
títulos) y Wikidata responde 403, así que muchos releases en español se descartaban como
«otra película» —justo los que traen Torrentio, FreeClaw y Magnetio.

Con la credencial de TMDb configurada hay una tercera vía (`/find` por IMDb y
`alternative_titles`): se toman los títulos de España y Latinoamérica y se descartan los
«working title». Sin credencial no se llama a TMDb y todo sigue igual. Los alias se cachean
24 h por título.

## Mejoras del aportador por API (26 de diciembre de 2026)

- **Clave de idempotencia determinista.** `request_key` se deriva de obra, hash, resolución y audios. Si un job muere tras crear el borrador, el siguiente intento devuelve el mismo borrador en vez de duplicarlo.
- **Técnica completa.** Códec, rango dinámico, contenedor, profundidad de bits y formato/canales de audio se leen del nombre (`construirTecnicaCompleta`). Lo que no lo dice el sitio se declara como manual.
- **Ranking sin recorte previo.** Antes de elegir, `rankTorrents` ya no descarta candidatos por seeders: una variante española y un origen buenos con pocas semillas pueden ganar.
- **Versiones alternativas.** Si la mejor versión de un pack es mala, se aporta la siguiente buena.
- **Idiomas.** Los idiomas que emite `LANGUAGE_BADGES` tienen ya código de UMBRA (`AUDIO_CODES`). Antes, algunos (húngaro, neerlandés, griego, hebreo, ucraniano, rumano, checo, tamil) no lo tenían y su pista se descartaba al enviar.
- **Borradores.** La resolución que falta se deduce del nombre de los archivos (si todos coinciden). El barrido respeta el presupuesto del gobernador de cuota. Al subir la firma de revisión a `v4`, los borradores bloqueados se vuelven a mirar una vez.
- **Caché.** «Sin ficha» negativa (3 días) evita repetir la búsqueda bilingüe. Los episodios de series se cachean 7 días.
- **Descubrimiento.** Torrent-First lee 2 páginas de CineCalidad (60 estrenos) y resuelve IMDb en paralelo. Las listas de Cinemeta/Nuvio se piden en paralelo, con concurrencia 6.
- **Sondeo de inspección.** Espera con backoff exponencial y jitter.

Las pruebas nuevas están en `test/umbra-mejoras.test.js`.

### Sin llamadas repetidas (26 de diciembre de 2026)

Cada llamada a UMBRA cuenta en el cupo, así que el aportador evita repetirlas:

- **Ficha de obra** (título, año, IMDb): se guarda en la caché 14 días. Antes cada tanda repetía la ficha y la búsqueda en Cinemeta de cada borrador.
- **Episodios de series**: `mapSeriesFiles` ahora guarda el catálogo en la caché (antes el runner lo pasaba y nadie lo guardaba, así que la caché nunca se llenaba). La revisión de borradores también la usa.
- **Duplicados, inspecciones y fuentes sin metadatos**: ya estaban en caché; sin cambios.
- **Cupo declarado por el sitio.** `X-RateLimit-Remaining` / `X-RateLimit-Reset` se guardan en `.umbra-estado.json` (`cupo_restante`, `cupo_limite`, `cupo_reset`). La tanda siguiente recorta su presupuesto a lo que queda menos una reserva y, si no queda nada y la ventana sigue abierta, se salta sin gastar peticiones. Sin fecha de renovación el dato solo se informa: no se deja de aportar por un valor viejo o mal leído.
- **Reparto por categoría.** Cada llamada se cuenta en `sesion`, `catalogo`, `inspeccion`, `borradores` o `escritura` según ruta y método: crear o guardar el borrador es escritura, no barrido (antes se contaba en el cubo del barrido y el informe culpaba a la categoría equivocada).
- **Backoff que de verdad escala.** El cache de «sin torrent» guarda los `intentos`: al segundo fallo el título se aplaza el doble y no vuelve a gastar búsqueda de ficha ni inspección en cada ventana.
- Los aciertos de caché cuentan como «ahorrados» en el resumen de cupo.

## Auditoría de cupo (29 de diciembre de 2026)

Revisión del gasto real de llamadas a UMBRA, con cuatro defectos corregidos y cubiertos por `test/umbra-cupo.test.js`:

- **Cabeceras ausentes ya no fingen cupo agotado.** `extraerRateLimit` convertía una cabecera que no existe en `remaining: 0` (`Number(null)`), así que el gobernador espaciaba *todas* las peticiones al máximo (1,5 s en vez de los 250 ms configurados) y el informe declaraba `cupoRestante: 0` en cada tanda. Ahora, sin cabecera no hay dato.
- **El cupo que declara el sitio se guarda y se aplica.** `cupo_restante`, `cupo_limite` y `cupo_reset` viven en `.umbra-estado.json`; la tanda siguiente recorta su presupuesto a lo que queda menos una reserva (`UMBRA_RESERVA_CUPO`) y se salta entera, sin gastar una petición, si la ventana sigue cerrada. `UMBRA_FORZAR_TANDA=1` y `--reanudar-cupo` lo ignoran a propósito.
- **El reparto por categoría mira el método HTTP.** `POST /api/aportes`, `PUT`/`DELETE /api/aportes/<id>` y `/submit` cuentan como `escritura`; `/duplicados/comprobar` como `inspeccion`; listar y leer los propios aportes, como `borradores`. Antes crear el borrador se apuntaba al cubo del barrido.
- **El backoff «sin torrent» cuenta los intentos.** El cache guarda `intentos`, de modo que el segundo fallo de un título aplaza el doble; antes el contador no existía y la escalada nunca se activaba.

El resumen del PR y `node scripts/umbra-estado.js` muestran ahora el cupo declarado, el presupuesto de la tanda y el reparto real de las llamadas.

## Auditoría de idiomas (29 de diciembre de 2026)

El aportador «no resolvía» releases cuyo nombre lo decía todo y, a veces, descartaba el torrent. La causa estaba en `addon/languages.js`: cuando el texto libre del release contiene una marca de audio (`audio`, `dub`, `doblaje`, `idioma`…), el detector acepta también códigos ISO de dos letras. Seis de esos códigos son palabras corrientes en español e inglés y se colaban como pista:

| Palabra del título | Código ISO | Se leía como |
| --- | --- | --- |
| `El` | `el` | griego |
| `De` | `de` | alemán |
| `It` | `it` | italiano |
| `He` | `he` | hebreo |
| `Da` | `da` | danés |
| `No` | `no` | noruego |

Consecuencias reales, antes de la corrección:

- **Descartes por «audio no español».** `El Protegido 2000 1080p … Dual Audio` daba `['griego']`; la puerta final del aporte (`clasificaIdiomas(ids, { completo: true })`) lo leía como idioma conocido y no español, así que el título se omitía y se reintentaba días después. Lo mismo con `It Follows`, `He Never Died`, `Da 5 Bloods` o `De la nada`.
- **Pistas inventadas en el borrador.** `El Señor de los Anillos 1080p Audio Latino` daba `latino + aleman + griego`: el aporte se enviaba con dos pistas de audio que el release no tiene.
- **El buscador también filtraba con esos datos.** `rankTorrents` usa las etiquetas de idioma del nombre; un falso «griego» podía rechazar el candidato antes de inspeccionarlo.

La regla ahora: un código de dos letras que además es palabra (`el`, `de`, `it`, `no`, `he`, `da`, `es`…) **sólo cuenta si va pegado a una marca de audio** (`EN audio`, `Audio DE`) o dentro de una etiqueta (`[DE]`, `[IT]`), y nunca detrás de una negación (`Sin audio DE`). En el resto del texto es el artículo, la preposición o el pronombre del título. Los códigos de tres letras (`ESP`, `LAT`, `CAS`, `SPA`…) no cambian.

Queda cubierto por `test/umbra-idiomas-titulos.test.js`: los ocho títulos de la tabla, la clasificación final del aporte, el ranking del buscador y un aporte completo en modo `publicar` que verifica que el borrador declara `['es']` y no una pista de griego.

### `HDRip` ya resuelve el origen

`HDRip` es el nombre que dan los trackers en español a un ripeo 720p/1080p desde streaming: dice que la copia se recodificó, pero no qué servicio la sirvió. Ahora `deducirOrigen` lo declara **`WEBRip`** («capturado o convertido desde streaming», el valor de UMBRA que corresponde) en lugar de dejarlo vacío, que era lo que hacía que estos aportes se omitieran en `auto-publicar`. `deducirProcesado` sigue marcándolos `Encode`.

Siguen sin resolverse a propósito `microHD` y la resolución suelta (`1080p`, `1080p-dual-lat`): pueden salir de un disco o de una emisión y no dicen cuál. Un nombre que mezcla marcas contradictorias (`BluRay HDRip`) también queda vacío.
