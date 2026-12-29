# API del asistente de aportes de UMBRA

`/aportar` **no es un formulario HTML**: es un asistente en JavaScript que crea
un borrador y lo envía a revisión por JSON. Esto es lo que el sitio hace de
verdad, leído de su propio JavaScript público (`/static/community.js`,
`/static/source-entry-v15.js`) y comprobado con la sonda del repositorio.

Todas las peticiones llevan:

| Cabecera | Valor |
| --- | --- |
| `Cookie` | sesión (`__Host-umbra`) |
| `Accept` | `application/json` |
| `X-CSRF-Token` | token de `<meta name="csrf-token">` (o del campo oculto `csrf_token`) |
| `Content-Type` | `application/json` (solo en las escrituras) |

Una **redirección** o un **401** significan sesión cerrada: nada de lo demás
importa hasta arreglarlo. Según [su página de cookies](https://umbra-lat.org/legal/cookies),
la sesión dura **7 días como máximo** y su identificador cambia cada cierto
tiempo: el aportador adopta el nuevo y lo guarda cifrado en la caché de Actions
para la ejecución siguiente; si no puede, avisa. Cuando la sesión muere del todo
y existen los secretos `UMBRA_USUARIO` y `UMBRA_CLAVE`, inicia sesión con la
cuenta (`addon/umbra-login.js`), guarda la cookie nueva y repite la tanda una vez. Cómo copiar la cookie para que dure:
[docs/umbra-aportar.md](umbra-aportar.md#cómo-copiar-la-cookie-tres-formatos-válidos).

Un **429** trae la espera en `Retry-After`, `retry_after_seconds` o las cabeceras `X-RateLimit-Reset` / `X-RateLimit-Remaining` (`extraerRateLimit`). El gobernador de cupo (`addon/umbra-cuota.js`) lee esas cabeceras, aplica ritmo adaptativo entre llamadas (`UMBRA_PACING_MS`, 250 ms por defecto) y limita el presupuesto por tanda (`UMBRA_MAX_LLAMADAS_API`, 220 por defecto) para cortar limpio antes de disparar un 429. Si el sitio responde `429`, respeta y persiste `cupo_hasta` en `.umbra-estado.json`, y la siguiente tanda salta automáticamente sin gastar peticiones mientras la espera siga vigente (`UMBRA_RESPETAR_CUPO=1`; se puede forzar con `UMBRA_FORZAR_TANDA=1`).

El cupo que el sitio **declara** también cuenta: `cupo_restante`, `cupo_limite` y `cupo_reset` se guardan en `.umbra-estado.json` y la tanda siguiente recorta su presupuesto a lo que queda menos una reserva (`UMBRA_RESERVA_CUPO`, 10 % por defecto). Si la ventana de renovación es creíble (entre ahora y 7 días) y no queda cupo, la tanda **se salta sin gastar una sola petición** hasta `cupo_reset`; con una ventana de minutos se sonda en vez de perder la ejecución. `--reanudar-cupo` borra también estos tres campos.

Cada llamada se apunta en un cubo de presupuesto según **ruta y método** (`categoriaDeLlamada`): `sesion` (`/aportar`, `/api/sesion`), `catalogo` (fichas, opciones, mapeo), `inspeccion` (`/fuente/verificar`, sondeos del trabajo y `/duplicados/comprobar`), `borradores` (listar y leer los propios aportes) y `escritura` (`POST /api/aportes`, `PUT`/`DELETE /api/aportes/<id>`, `/submit`). Antes se clasificaba solo por ruta, así que crear el borrador se contaba como barrido y el informe culpaba a la categoría equivocada. El reparto aparece en `cuota.porCategoria` y en el resumen del PR. Dentro de una tanda, el aportador repite hasta 180 s en total por petición y, si el sitio pide más en modo automático, espera ese tiempo y sigue con el mismo título, hasta 4 veces y sin pasar de `UMBRA_TIEMPO_MAX_MIN` (`esperas_cupo` en el informe). Si aun así no se repone, la tanda se detiene y lo que falta queda para la siguiente. Una verificación de Cloudflare la detiene siempre: no se intenta resolver.

Un corte de red o un **502/503/504** se repite hasta dos veces en las lecturas, las
comprobaciones y la creación del borrador (con el mismo `request_key`). Guardar
cambios y enviar no se repiten: la primera petición pudo haber llegado.

## Flujo

1. **Ficha del catálogo**

   ```http
   GET /api/aportes/obras/buscar?q=<título>&page=1&locale=es&phase=fast&plots=visible
   → { results: [{ work_id, title, original_title, year, kind, ... }], has_more, pending_enrichment }
   ```

   Con `pending_enrichment: true` la respuesta está a medias: el asistente la
   repite con `phase=complete`, y el aportador también si aún no tiene una ficha
   segura.

   Las obras que UMBRA aún no tiene llegan como propuestas de TMDB o Cinemeta, sin
   `work_id`. Al elegir una, el sitio le prepara la ficha, que **se incorpora al
   catálogo cuando se aprueba el aporte**:

   ```http
   POST /api/aportes/obras/seleccionar
   { "provider": "cinemeta", "media_type": "movie", "external_id": "tt15239678", "locale": "es" }
   → { work: { id, title, year, kind, external_proposal }, episodes }
   ```

   `GET /api/aportes/opciones?q=&work_id=<id>` devuelve el detalle de una ficha
   (temporadas, episodios y `limits.files`).

2. **Inspección del magnet** (no descarga el vídeo; busca pares que compartan la
   lista de archivos)

   ```http
   POST /api/aportes/fuente/verificar
   { "kind": "torrent", "identifier": "<btih de 40 hex>" }
   → { job: { id, state } }        # queued | running | complete | unavailable
   → { inspection: { ... } }       # o el resultado directo, sin trabajo

   GET  /api/aportes/torrent/trabajos/<job>
   → { job: { state, inspection: { id, source, files: [{ path, size_bytes, excluded,
                                   exclusion_reason, technical_labels }],
                                   metadata_verified } } }
   ```

   **Solo admite magnets de un único BTIH v1** (40 hex o 32 en base32) o el BTIH
   suelto: ni `.torrent`, ni otros enlaces, ni torrents solo v2.

   `state: "unavailable"` **no** significa fuente inválida: es «sin metadatos
   ahora mismo» y se puede reintentar. `GET /api/aportes/torrent/inspecciones/<id>`
   recupera una inspección ya hecha.

3. **Aviso de duplicado** (la misma comprobación que hace el asistente)

   ```http
   POST /api/aportes/duplicados/comprobar
   { "work_id": 42, "kind": "version", "source": { "kind": "torrent", "identifier": "…" },
     "files": [{ "path": "…", "size_bytes": 1, "excluded": false, "episodes": [] }] }
   → { "duplicate": "mensaje" }    # vacío/ausente = libre
   ```

4. **Borrador**

   ```http
   POST /api/aportes        { ...payload, "request_key": "<uuid>" }   → { contribution }
   PUT  /api/aportes/<id>   { "revision": n, "payload": { ... } }     → { contribution }
   GET  /api/aportes/<id>                                             → { contribution }
   ```

   `request_key` hace la creación **idempotente** (reintentar no duplica). El
   `PUT` es optimista: si la revisión no es la actual, el sitio responde `409`.

5. **Envío a revisión**

   ```http
   POST /api/aportes/<id>/submit   { "revision": n }   → { contribution }
   ```

## Cuerpo del aporte (`payload`)

Reproduce `ordinaryPayload()` del asistente. Los campos opcionales solo van
cuando tienen valor.

```json
{
  "work_id": 42,
  "kind": "version",
  "source": { "kind": "torrent", "identifier": "<btih>" },
  "torrent_inspection_id": 31,
  "files": [
    {
      "path": "Peli/peli.mkv",
      "size_bytes": 1000,
      "duration_seconds": null,
      "file_hash": "",
      "episodes": [],
      "ordering": "aired",
      "excluded": false,
      "exclusion_reason": "",
      "mapping_confirmed": true,
      "include_extra_confirmed": false
    }
  ],
  "technical": {
    "resolution": "1080p",
    "source": "WEB-DL",
    "processing": "unknown",
    "video_codec": "unknown",
    "dynamic_range": "unknown",
    "container": "unknown",
    "bit_depth": null,
    "frame_rate": null,
    "duration_seconds": null,
    "edition": "",
    "release_group": "",
    "evidence": "",
    "audio": [{ "language": "es-ES", "format": "unknown", "channels": "unknown" }],
    "subtitles": []
  },
  "technical_editing": {
    "automatic": { "source": { "value": "WEB-DL", "method": "filename-labels-v1" } },
    "manual": ["resolution"]
  },
  "notes": ""
}
```

Reglas que aplica el propio asistente y que el aportador replica:

- En **películas** con más de un vídeo en la fuente, solo uno puede ir incluido.
- Los archivos que no son vídeo van excluidos con su `exclusion_reason`, igual que
  las muestras y extras que la inspección ya marca con `excluded`.
- **Idiomas**: `es` es español **latino** (lleva la bandera de México) y `es-ES`,
  **castellano**. Se declaran todos los que dice el release; si no dice ninguno,
  `unknown`. «Español» a secas no dice cuál es: se mira el audio real y, si
  tampoco lo aclara, va `unknown` y el aporte queda en borrador.
- **Datos técnicos**: salen del nombre de cada vídeo, que el sitio ya lee en
  `technical_labels`, y solo si coinciden en todos los incluidos. El origen y el
  procesado que el sitio no reconoce se deducen como dice «Origen y procesado».
  `UMBRA_ORIGEN_TECNICO` y `UMBRA_PROCESADO` mandan sobre ellos.
  `technical_editing` distingue lo que leyó el sitio de lo que se declara a mano.
- Cada campo de `technical` se valida contra una lista cerrada: si el valor no
  está en su vocabulario, el sitio responde `400` con «<campo>: selecciona un
  valor normalizado válido» y el aporte se pierde. El bot lo evita con
  `addon/umbra-tecnica.js` (tabla de traducciones inequívocas, lo ambiguo va como
  `unknown`) y, si aun así hay `400`, rebaja el campo culpable y reintenta.
- Para enviar a revisión exige **resolución, origen y al menos un idioma**.
- En **series** cada archivo necesita `episodes` (`season`/`episode`) y
  `mapping_confirmed: true`.
- `target_version_id` solo aparece cuando `kind` no es `version`.

### Origen y procesado

`technical.source` y `technical.processing` son listas cerradas: el sitio espera
el texto exacto. `addon/umbra-release.js` los deduce del nombre.

| `source` | Qué es | Marcas que se reconocen |
| --- | --- | --- |
| `WEB-DL` | descargado de un servicio de streaming | `WEB-DL`, `WEBDL`, `1080p.WEB.H264` |
| `WEBRip` | capturado o convertido desde streaming | `WEBRip`, `WEB-DLRip`, `WEBCap`, `HDRip`/`HD-Rip` |
| `Blu-ray` | extraído del disco | `BluRay`, `BDRip`, `BRRip`, `BDRemux`, `BD25`/`BD50`, `[BD]` |
| `HDTV` | grabado de la televisión | `HDTV`, `PDTV`, `DSR`, `SATRip`, `TVRip`, `DVB` |
| `DVD` | extraído del disco | `DVDRip`, `DVD5`, `DVD9`, `DVD` |
| `Other` | otra fuente | `CAM`, `TS`, `Telecine`, `Screener`, `VHSRip` (las grabaciones de cine no se aportan: `grabacion_cine`) |

| `processing` | Marcas |
| --- | --- |
| `REMUX` | `REMUX`, `BDRemux` |
| `Encode` | `BRRip`, `BDRip`, `WEBRip`, `DVDRip`, `microHD`… o Blu-ray con `x264`/`x265` |

Se busca en este orden: `UMBRA_ORIGEN_TECNICO`, lo que leyó el sitio, el nombre
del archivo, sus carpetas y el nombre del torrent. Si nadie lo dice, o unos
archivos dicen Blu-ray y otros WEB-DL, **no se inventa**: `microHD` o
`1080p-dual-lat` no aclaran la fuente. `HDRip` sí se resuelve como `WEBRip`: es
el nombre que dan los trackers en español a un ripeo 720p/1080p desde streaming
(no dice qué servicio, así que no se declara `WEB-DL`). Con el ID de IMDb se pregunta a RemuxDB y a
TorrentClaw (`addon/umbra-origen.js`), sin descargar vídeo:

1. **Otro nombre del mismo archivo** (mismo info-hash o mismo tamaño exacto) que sí lo diga.
2. **La duración.** Recodificar no la cambia, y el disco y el streaming casi nunca duran
   igual. Se compara con las copias de la misma obra que dicen su origen: tienen que
   coincidir al menos 3 (0,06 s; si hay pocas, 0,25 s) y estar de acuerdo el 90 %. Los
   capítulos no deciden, pero si apuntan a otra cosa no se responde.
3. Si sale de streaming, es `WEB-DL` cuando su vídeo tiene el bitrate de otro WEB-DL, y
   `WEBRip` si usa un códec que ningún original usa, pesa menos del 70 % que el más ligero
   o lleva la marca de un codificador (`x265`, `10bit`, `QSVEnc`…). Si no, queda sin decidir.

Con unas 7.000 copias de origen conocido, disco o streaming se acertó en el 98-99 % y no
se respondió en 1 de cada 5. `WEB-DL` acertó en torno al 96 %; `WEBRip` es lo menos seguro
(4 de cada 5). `origen_segun` y el resumen dicen de dónde salió. Si nada lo aclara:

- entre los torrents que encajan se prefiere el que dice origen e idioma y,
  después, el que aclara el idioma; si sus archivos no dicen el origen, con
  `publicar` se prueba otro torrent que sí lo diga;
- si no lo hay, con `publicar` el título se omite (`sin_origen`), porque el sitio no lo
  aceptaría; con `borrador`, se guarda y el aviso pide elegirlo a mano.

### Idioma del audio

El sitio rechaza un envío sin al menos un idioma. Si el buscador no lo sabe, se
mira en los nombres de los archivos, **detrás** del año, la resolución o el
episodio, o entre corchetes: antes está el título, y «The Italian Job» no está en
italiano. `Dual-Lat` es latino y `Dual-Cast`, castellano.

Si los nombres no lo aclaran, `addon/umbra-audio.js` pregunta a bases que ya
leyeron las pistas del archivo. No descarga vídeo.

| Fuente | Cuándo | Qué se le envía |
| --- | --- | --- |
| [RemuxDB](https://remuxdb.1632022.xyz) | `UMBRA_REMUXDB=1` (los workflows lo activan; `0` lo apaga) | ID de IMDb, episodio y un identificador al azar |
| [TorrentClaw](https://torrentclaw.com) | si existe el secreto `TORRENTCLAW_API_KEY` | ID de IMDb, temporada y tu clave |

- Solo vale el dato del **mismo info-hash**. En español manda el título de la
  pista («Latino», «Spanish (Spain)»…), porque el código `spa` sirve para los dos.
- Si el audio no es ninguno de los pedidos, se busca otro torrent del título; si
  no lo hay, se omite.
- Si solo se sabe que es español, queda en **borrador** para que lo escuches.
- Si falla una fuente se sigue con la otra. Con 401, 403, 429 o tres fallos
  seguidos deja de consultarse en esa tanda. `idioma_segun` dice de dónde salió
  cada idioma y `audio`, cómo respondió cada fuente.

La clave gratuita de TorrentClaw es para uso personal no comercial y prohíbe
copiar su catálogo ([condiciones](https://torrentclaw.com/terms)): por eso nada se
guarda en disco. Pregúntales si tu uso está permitido antes de activarla.

Si nada dice el idioma, `publicar` omite el título (`sin_idioma`).

### Episodios

`mapSeriesFiles` asigna los episodios, también cuando la fuente trae uno solo:

1. `POST /api/mapeo/sugerir` con `{ work_id, files: [{ path, size_bytes,
   duration_seconds }] }`. Como el asistente, solo se aceptan las propuestas con
   `confidence: "candidate"`, sin `warnings` y con episodios del catálogo. Si el
   sitio avisa de una duda, ese archivo queda fuera.
2. Lo que el sitio no resuelve se lee del nombre: `S01E02`, `1x02`, `T01XE01`,
   `T01C02`, `[Cap.102]`, `2ª Temporada/05.mkv`, `S01E01E02` o `S01E01-E03`. Sin
   temporada, por numeración absoluta (`One Piece 1085`, `2de4`): la de la ficha o,
   si no la trae, contando sus episodios cuando van seguidos. Un número sin más
   marca solo vale si cada archivo del pack tiene el suyo. «Capítulo 120» es el
   120 si la temporada lo tiene; si no, el 1x20.
3. Si falta algún episodio, se pide al sitio que actualice el catálogo de la
   ficha (`POST /api/aportes/obras/<id>/episodios/actualizar`). Un simulacro no.

Dos archivos para el mismo episodio: gana el de más resolución y, si empatan, no
se incluye ninguno.

### Borradores que el sitio rechazó

`auto-publicar` empieza por los atrasados, también si no hay títulos nuevos. De
cada uno se lee el borrador (los datos están en `contribution.payload`) y, si le
falta el origen, el idioma o los episodios, se completa **solo** lo que dicen los
nombres de sus archivos (y, para el idioma y el origen, lo que saben RemuxDB y
TorrentClaw), se guarda con `PUT` y se envía con la revisión nueva. Un episodio puesto
a mano no se cambia.

- Si queda algo por saber, no se envía: `borradores.enviados[].ayuda` dice qué
  elegir en `/aportes`.
- Un borrador que no se pudo enviar no se repite hasta que lo edites, pasen 7
  días, cambien las fuentes de audio o el bot aprenda a resolver algo más
  (`bloqueados` en `.umbra-estado.json`).
- Un aporte que UMBRA ya tiene (`Este aporte (#…) ya existe` o `409` duplicado) se da por terminado y, con `UMBRA_BORRAR_DUPLICADOS=1` (activo por defecto en los workflows), el bot borra ese borrador duplicado de forma automática; con `0`, sale en el resumen para que lo borres a mano.
- Un borrador cuyo audio real está confirmado como no español (inglés, portugués, francés, etc.) se purga automáticamente cuando `UMBRA_PURGAR_NO_ESPANOL=1` (activo por defecto en los workflows; los que tienen idioma `unknown` o dudoso nunca se borran).
- Además de completar el origen a partir del nombre de los archivos, `addon/umbra-borradores.js` intenta rescatar borradores sin origen preguntando a RemuxDB y TorrentClaw por duración y pistas del mismo info-hash (`intentarCompletarOrigen`), y puede cortar pronto la paginación de `/api/aportes` cuando la página ya no trae borradores antiguos (`UMBRA_CORTE_BORRADORES=1`).
- Un `es-ES` que solo se apoya en «Español» se vuelve a comprobar, y una grabación
  de cine no se envía. Si ya lo revisaste, envíalo tú o apúntalo en `.umbra-enviar`.
- Si la ficha se dedujo solo por el año, no se envía nunca solo (`revisar`). Cuando
  lo compruebes, envíalo tú o apunta su número en `.umbra-enviar`.

**Cambiar el torrent.** Si el que tiene el borrador no sirve (nada dice su origen o
qué español lleva, no tiene español, es de otra serie o es de mala calidad), la
misma tanda busca otro del mismo título o episodio antes de seguir con lo nuevo:

- Solo vale uno del que se sepa a la vez el origen y si es latino o castellano, y que no sea el que ya
  tenía. Se guarda en el **mismo borrador** con `PUT` y se envía. Si el sitio no deja
  cambiar la fuente, se crea otro aporte y el viejo se puede borrar.
- La ficha tiene que ser segura: su ID de IMDb, el mismo título en Cinemeta o que el
  archivo empiece por ese título. Si no, el borrador queda para ti.
- No se toca si lo has editado desde el último rechazo ni si está en `.umbra-enviar`.
- Cada cambio gasta una comprobación. Si se acaba el cupo, lo que falta se guarda en
  `sustituir` y va primero en la tanda siguiente. Si no hay otro torrent que sirva,
  se vuelve a buscar a los 7 días.

## Comprobado en el runner

Con el secreto `UMBRA_COOKIE` actualizado, la sonda (que en la rama principal corre en cada push a los
archivos que vigila) confirma el circuito completo desde GitHub Actions:

- `GET /aportar` → `200` con sesión iniciada (sin redirección al acceso).
- `GET /api/sesion` → `200`.
- `GET /api/aportes/obras/buscar?q=El protegido` → `200` con 6 fichas; la
  primera es `work_id: 834 · El protegido · 2000 · movie`.

La cookie **no está atada a la IP**: sirve desde el runner. Y las fichas del
catálogo se identifican con `work_id` (las propuestas externas de TMDB/Cinemeta
llegan sin él hasta que se seleccionan).

## Modos del aportador

| Modo | Qué hace | Escribe en el sitio |
| --- | --- | --- |
| `descubrir` | Sesión, CSRF y búsqueda de la ficha | No |
| `simulacro` | Todo el flujo y el cuerpo exacto del aporte | Solo consulta (inspección y duplicados) |
| `borrador` | Crea el borrador y se detiene para revisarlo en `/aportes` | Un borrador, sin enviar |
| `publicar` | Crea el borrador y lo envía a revisión, salvo que la ficha coincida solo por el año | Borrador + envío |

`UMBRA_MAGNET` (magnet o BTIH) aporta una fuente concreta sin pasar por los
proveedores del addon; `UMBRA_NOMBRE` y `UMBRA_CALIDAD` acompañan a ese modo
manual. `UMBRA_WORK_ID` se salta la búsqueda de ficha.

## Magnets, nombres y packs

Un aporte es **una ficha + un magnet + la lista de archivos**, con `excluded`
por archivo. No existe «lote»: lo que aportas se agrupa siempre por ficha.

**El nombre del magnet** viene de la inspección del servidor, que devuelve los
nombres y tamaños originales (`inspection.files`). El aportador no inventa
nombres: los usa tal cual para el archivo, y para `UMBRA_NOMBRE`/título del
release cuando aportas a mano con `UMBRA_MAGNET`.

**Máximo por película**: una ficha admite una ejecución por aporte y el
aportador no crea dos aportes de la misma ficha en una corrida
(`UMBRA_MAX_APORTES`, por defecto `1`). Si la fuente trae varias copias del
mismo título, se aporta **una** versión (la de mayor calidad) y el resto queda
excluido con su motivo.

**Cómo se reconoce un pack** (`planPack`, sin escribir nada):

| Forma | Señal | Qué hace |
| --- | --- | --- |
| `unico` | un solo vídeo en una ficha de película | una versión, ese archivo |
| `serie` | ficha de serie (aunque traiga un solo episodio) o varios nombres con `S01E02` / `1x02` / `Temporada 2 Episodio 5` | un aporte con todos los archivos, cada uno con su episodio del catálogo |
| `partes` | `CD1/CD2`, `Disc1/2`, `Parte 1/2` | **no** se aporta: UMBRA espera un archivo por versión |
| `lote-peliculas` | cada vídeo en su propia carpeta, o de años distintos | un aporte **por película**, buscando su ficha por el nombre de la carpeta |
| `multiples-versiones` | varios vídeos del mismo título | se aporta el mejor (calidad, códec, tamaño) y se excluyen los demás |

Detalles que importan:

- En `serie`, un episodio que **no está en el catálogo** se excluye del aporte y
  se informa (`report.pack.episodios.fuera`): no se declara una correspondencia
  que no existe.
- En `lote-peliculas` con `UMBRA_PACK=dividir`, cada película busca su ficha con
  el nombre de la carpeta (sin el año en el texto de búsqueda) y necesita una
  coincidencia razonable; si no la hay, ese archivo se informa y no se aporta.
  Entran hasta `UMBRA_MAX_APORTES` películas del lote. Solo afecta a los magnets:
  los títulos buscados y las fuentes que no son un lote siguen el camino normal.
- El año sale del nombre: el que va entre paréntesis o, si no, el último. Así
  «Blade Runner 2049 2017» es *Blade Runner 2049*, de 2017.
- Los extras, samples y tráilers nunca ganan la elección del vídeo principal.
- Si el release elegido no da metadatos, no trae vídeos (rar, iso) o viene en
  partes, se prueban hasta **2** más de la misma búsqueda
  (`torrent.descartados`).

## Publicar solo: `auto-publicar`

El workflow usa **`auto-publicar`** por defecto: crea el borrador y lo envía a
revisión con `POST /api/aportes/:id/submit`. No aparece en el catálogo hasta que
UMBRA lo aprueba. Si prefieres revisarlos antes, pon la variable del repositorio
**`UMBRA_MODO=auto`**: deja los borradores en `/aportes` y no envía nada.

## Funciona solo (Umbra Pro)

No hay nada que configurar ni lista que mantener: **cada 3 horas**
(00, 03, 06… 21 UTC) el aportador se despierta y ejecuta el ciclo completo de
**Umbra Aportador Pro**:

1. **Respeta el cupo y diagnostica el entorno**: si en la tanda anterior UMBRA
   respondió `429` con una espera aún vigente, salta la ejecución sin desperdiciar
   peticiones (`UMBRA_RESPETAR_CUPO=1`). Antes de aportar, corre un diagnóstico
   rápido (`scripts/umbra-doctor.js --sin-red`).
2. **Auto-saneamiento previo de borradores**: purga borradores con audio
   confirmado no español (`UMBRA_PURGAR_NO_ESPANOL=1`), rescata borradores
   antiguos a los que solo les faltaba el origen, repara los pendientes y borra
   duplicados confirmados (`UMBRA_BORRAR_DUPLICADOS=1`).
3. **Cola prioritaria y descubrimiento inteligente (`UMBRA_DESCUBRIR=smart`)**:
   procesa primero `aportes.txt` y los borradores que necesitan sustitución de
   torrent. Después, completa la tanda con descubrimiento inteligente (que desde
   el 29-dic-2026 también barre años antiguos, `UMBRA_ANIOS_POR_TANDA`; el año
   usado queda en `report.auto.anios`):
   - mezcla catálogos de estrenos/recientes con **cursores persistentes** en
     `.umbra-estado.json` para no quedarse atascado en las mismas primeras páginas;
   - prioriza **fuentes hispanas** (CineCalidad, DonTorrent) y listas
     *torrent-first* que ya tienen releases en español antes de gastar búsquedas;
   - filtra años futuros (`> año actual + 1`) y evita títulos en backoff de «sin
     torrent» con espera escalonada (2 días para estrenos recientes, hasta 7 días
     o más para catálogo antiguo).
4. **Caché persistente y bilingüe (`addon/umbra-cache.js` + `addon/umbra-torrent.js`)**:
   - consulta las fichas de UMBRA por **IMDb/TMDb** y título tanto en español
     como en inglés (`buscarFichaUmbraBilingue`), recordando el `work_id` entre
     tandas;
   - reutiliza inspecciones de torrents, comprobaciones de duplicados y pistas de
     audio sin repetir llamadas innecesarias a la API de UMBRA;
   - veta de forma temprana torrents cuyo audio real ya consta no español en
     RemuxDB/TorrentClaw y enriquece los datos técnicos (HDR/DV, códec, contenedor,
     grupo de release) desde el nombre del torrent.
   - permite aportar un `.torrent` local sin pasar por inspección de red mediante
     `UMBRA_TORRENT_ARCHIVO=/ruta/al/archivo.torrent` (`leerTorrentLocal` +
     `inspeccionDesdeTorrentLocal`).
5. **Gobernador de cupo y telemetría continua (`addon/umbra-cuota.js` + `addon/umbra-telemetria.js`)**:
   - espacia llamadas con ritmo adaptativo, lee `X-RateLimit-*` y corta limpio al
     alcanzar `UMBRA_MAX_LLAMADAS_API`;
   - persiste el cupo declarado por el sitio (`cupo_restante`/`cupo_limite`/`cupo_reset`)
     y recorta con él el presupuesto de la tanda siguiente, con reserva y salto de
     tanda cuando la ventana sigue cerrada;
   - reparte el gasto por categoría leyendo también el método HTTP, para que las
     escrituras no se cuenten como barrido de borradores;
   - guarda el historial de las últimas 20 tandas, ranking de proveedores, fuentes
     débiles y diagnóstico del cuello de botella en `.umbra-estado.json`;
   - escribe un resumen enriquecido en el PR y en `GITHUB_STEP_SUMMARY` junto al
     estado acumulado (`scripts/umbra-estado.js`).

Si un día quieres pararlo: `Actions → «Aportar torrents a UMBRA» → ⋯ → Disable
workflow`.

## Un clic, sin formulario

`Actions → «Aportar torrents a UMBRA» → Run workflow` **no pide ningún dato**:
el workflow no declara inputs, así que el botón ejecuta directamente el modo
automático. Cualquier ajuste fino se hace con **variables del repositorio**
(`Settings → Secrets and variables → Actions → Variables`), no con formularios:

| Variable | Por defecto |
| --- | --- |
| `UMBRA_MODO` | `auto-publicar` (`auto` = solo borradores) |
| `UMBRA_CALIDADES` | `2160p,1080p` |
| `UMBRA_ANIO_MIN` / `UMBRA_ANIO_MAX` | `1913` / `2037` |
| `UMBRA_IDIOMAS` | `castellano,latino,espanol` |
| `UMBRA_PERMITIR_SIN_IDIOMA` | `0` (`1` acepta releases que no declaran idioma) |
| `UMBRA_SOLO_ESPANOL` | `1` (modo estricto: nada con audio no español se aporta; `0` lo relaja) |
| `UMBRA_PURGAR_NO_ESPANOL` | `1` (**borra** borradores existentes con audio confirmado no español; `0` lo desactiva) |
| `UMBRA_BORRAR_DUPLICADOS` | `1` (**borra** el borrador cuando el sitio responde que ese aporte ya existe; `0` lo desactiva) |
| `UMBRA_RESPETAR_CUPO` | `1` (salta la tanda si sigue vigente el `Retry-After` de un `429` previo) |
| `UMBRA_DESCUBRIR` | `smart` (torrent-first + fuentes hispanas + cursores; `clasico` usa solo catálogos populares) |
| `UMBRA_ANIOS_POR_TANDA` | `3` (años antiguos que barre el descubrimiento por tanda con el catálogo por año de Cinemeta; `0` lo apaga) |
| `TMDB_READ_ACCESS_TOKEN` / `TMDB_API_KEY` | — (secreto opcional: fichas completas y TMDb ↔ IMDb; el barrido de años no la usa) |
| `UMBRA_MAX_LLAMADAS_API` | `220` (presupuesto máximo de llamadas a UMBRA por tanda para evitar 429) |
| `UMBRA_RESERVA_CUPO` | reserva de llamadas que no se gastan (10 % de `UMBRA_MAX_LLAMADAS_API`, mínimo 5) |
| `UMBRA_CORTE_BORRADORES` | `1` (corta la paginación de `/api/aportes` cuando ya no hay borradores antiguos) |
| `UMBRA_REMUXDB` | `1` (`0` = no consultar el audio real en RemuxDB) |
| `UMBRA_MIN_SEEDERS` | `3` (`0` = sin mínimo) |
| `UMBRA_MAX_APORTES` / `UMBRA_MAX_POR_OBRA` | `400` / `3` |
| `UMBRA_META_ENVIADOS` | `400` (meta acumulada de aportes **enviados** entre tandas; `0` la desactiva) |
| `UMBRA_COLA` | `aportes.txt` |

Variables locales adicionales: `UMBRA_COOKIE_FILE` (ruta a un archivo local de
cookies con permisos `0600`, como alternativa a `UMBRA_COOKIE`),
`UMBRA_TORRENT_ARCHIVO` (archivo `.torrent` local cuyo metainfo se lee
directamente sin esperar a `/api/aportes/fuente/verificar`), `UMBRA_PACING_MS`
(250 ms entre llamadas a UMBRA), `UMBRA_FORZAR_TANDA=1` (ignora una pausa de
cupo guardada) y `UMBRA_PRO=1` (activa las funciones Pro en pruebas o entornos
con `fetcher` propio).

Para un título puntual existe el workflow aparte **«Aportar un título concreto
(manual)»**, que sí pregunta título, año, magnet y modo. Si no lo abres, no
molesta.

`test/workflows.test.js` comprueba que todos los workflows son válidos para
GitHub: un `default` de un input `choice` fuera de sus `options` invalida el
archivo entero y el aportador no se ejecutaba.

## Magnetar lo encuentra y el aportador no

Los dos usan el mismo buscador; cambia el filtro. Magnetar enseña por defecto
**cualquier idioma**, también los releases que no declaran ninguno. El aportador
solo acepta los que **declaran** castellano, latino o español. Para comparar, deja
solo esos tres idiomas en `/configure`.

Los seeders no descartan por sí solos: si ningún release llega a
`UMBRA_MIN_SEEDERS`, se usa el mejor de los que hay (las webs en español no
publican ese dato) y el informe lo dice en `torrent.filtros.relajado`.

**Modo estricto (`UMBRA_SOLO_ESPANOL=1`, por defecto)**: aunque un magnet o un
nombre diga «Latino», si RemuxDB/TorrentClaw ve que el audio real no es
español, el aporte se omite antes de crear el borrador (mensaje
`omitido: el audio no es español (…)`). Lo que **no declara idioma** sigue
quedando en borrador para revisión, nunca se envía sin confirmar. Para limpiar
los borradores que ya existen con audio confirmado en otro idioma, ejecuta el
modo `borradores` con `UMBRA_PURGAR_NO_ESPANOL=1` (en `auto-publicar` corre
solo antes de la tanda; en modo `auto` también, sin enviar nada): se borran y
quedan anotados en `report.borradores.purgados` y en la sección «Borrados por
no ser español» del resumen (los que tienen `unknown` o sin idioma no se
tocan). Qué torrents descartó el ranking y por qué queda en
`report.torrent.filtros.rechazados`. **Qué fuentes fallaron y por qué** queda en
`report.torrent.fuentes` (las de los elegidos) y en
`report.torrent.fuentes_stats` (`{ succeeded, failed, byCode, skipped, fuentes }`,
con pares `fuente:CODIGO×n`), y el error `sin_fuente` lo resume en el propio mensaje, p. ej.
`(fuentes: 2 respondieron, 3 fallaron; peerflix:UPSTREAM_TIMEOUT×2)`.
Un addon de Stremio que ha perdido su perfil aparece como
`latinobox:UPSTREAM_UNCONFIGURED×1` (devuelve un aviso sin `infoHash`, no una
búsqueda vacía) y su puerta lo enfría tras dos fallos, así que no cuesta una
petición por título: `node scripts/umbra-doctor.js --profundo` dice cuáles están
en ese estado.

**Fuentes de terceros por variables del repositorio (activas salvo `off`):**

- `COMET_BASE_URL` — Comet (`comet.elfhosted.com` por defecto): instancia pública de terceros, compartida y
  rate-limited; su instancia pública devuelve sobre todo streams **debrid**, por lo que el aportador puede no
  obtener torrents sin clave de debrid. `COMET_BASE_URL=off` lo omite. Para un perfil con P2P activado, pega la
  URL de instalación generada en su configurador (origen + ruta con la configuración, como Magnetio).
- `MEDIAFUSION_BASE_URL` — MediaFusion (`mediafusion.elfhosted.com` por defecto): instancia pública de terceros,
  compartida y rate-limited; el P2P depende del perfil configurado en la instancia. `MEDIAFUSION_BASE_URL=off` la omite.
- `LATINOBOX_BASE_URL` — LatinoBox (español latino y castellano, P2P sin cuenta, activo por defecto desde el
  26-dic-2026): su raíz declara `configurationRequired: true` y sin configurar solo devuelve un aviso sin
  `infoHash`, así que por defecto se usa el perfil P2P público que genera su configurador (ruta `/c/<token>`:
  cascada latino→castellano, 4K/1080p/720p/480p, sin CAM, sin clave de TorBox). Verificado en vivo el
  26-dic-2026. Para otro perfil (solo latino, TorBox propio…: la clave viajaría en la URL), genera la URL de
  instalación en ese configurador y copia **origen + ruta `/c/…`** en esta variable (como en Magnetio).
  Ejemplo: `LATINOBOX_BASE_URL=https://latinobox.daleplay.biz/c/<config-elegida>`. `LATINOBOX_BASE_URL=off` lo omite.
- `TORRENTCLAW_BASE_URL` — TorrentClaw (`https://torrentclaw.com/api/stremio` por defecto): endpoint público de
  addon sin cuenta ni clave (plan gratuito, 15 streams por título), con streams P2P con `infoHash` en la raíz
  (verificado en vivo el 26-dic-2026, película y serie). No se usa su API con clave. `TORRENTCLAW_BASE_URL=off`
  lo omite; con la URL de su configurador se puede fijar un perfil propio.
- `METEOR_BASE_URL` — Meteor (`meteorfortheweebs.midnightignite.me/v2/<token>` por defecto): addon de matching
  «conservador y consciente de franquicias»; verificado en vivo el 26-dic-2026 (película y serie) con streams P2P
  y mucho castellano/latino. Su perfil viaja en la ruta `/v2/<token>` (blob opaco): ese token es la credencial del
  perfil, así que si se regenera hay que fijar el nuevo en esta variable. `METEOR_BASE_URL=off` lo omite.
- `SPANISHSTREAMS_BASE_URL` — Spanish Streams (`965d83ef8484-stremio-latino.baby-beamup.club` por defecto): addon
  en Beamup de torrents **solo con audio en español** (latino/castellano), verificado en vivo el 26-dic-2026
  (película y serie). Solo se consumen sus streams; sus catálogos no se proxifican. `SPANISHSTREAMS_BASE_URL=off`
  lo omite.
- `STREMTHRU_BASE_URL` — StremThru Torz (`stremthru.13377001.xyz/stremio/torz/<perfil>` por defecto): perfil
  facilitado por el propietario el 26-dic-2026, decodificado como `indexers: null` y un almacén `p2p` sin token.
  Solo se consumen sus streams internamente; no se proxifica su manifiesto ni su configurador. El adaptador conserva
  `description`, `behaviorHints.filename`, `videoSize` y `fileIdx`, y distingue audio de subtítulos antes del filtro de
  idiomas. `STREMTHRU_BASE_URL=off` lo omite. **Su disponibilidad en vivo está pendiente de comprobación**: las pruebas
  usan respuestas simuladas y el contrato se contrastó con el código público de StremThru, no con una sonda al host.
- `PEERFLIX_BASE_URL=off` — cualquier addon de Stremio se omite con `off` (la URL no es válida y la fuente queda
  como «inaplicable», sin gastar peticiones). Útil con Peerflix caído (HTTP 524 desde el 23-dic-2026; ver
  `docs/provider-history.md`). Torrentio es inestable por diseño (errores 502 recurrentes).

Comet, MediaFusion y LatinoBox quedan activos por defecto desde el 26-dic-2026 por petición expresa del
propietario, igual que Torrentio, Peerflix, TorrentsDB, FreeClaw y Magnetio (25-dic-2026), y TorrentClaw se
sumó ese mismo día tras su comprobación en vivo, y después Meteor, Spanish Streams y StremThru Torz a petición del propietario;
los demás addons
anidados (annatar, jackettio, etc.) siguen
sin integrarse. FreeClaw, Torrentio, TorrentsDB, LatinoBox (perfil `/c/…`), TorrentClaw, Meteor y Spanish Streams están verificados en
vivo (manifiesto + `/stream` por IMDb); aun así, la primera ejecución real de cada fuente hay que leerla en
`fuentes_stats`. StremThru Torz queda integrado, pero su disponibilidad en vivo está pendiente y no debe darse por
verificada por estas pruebas simuladas.

| Mensaje | Qué pasa | Qué hacer |
| --- | --- | --- |
| `no devolvió ningún torrent en castellano/latino/espanol` | Ningún release declara español | El propio mensaje dice cuántas fuentes respondieron y cuáles fallaron (`peerflix:UPSTREAM_TIMEOUT×2`…): si las fuentes están caídas, se reintenta a los 7 días; si las fuentes responden pero nada declara español, es el filtro: se reintenta a los 7 días. Con `UMBRA_PERMITIR_SIN_IDIOMA=1` entran los que no dicen el idioma, pero solo se envían si lo dicen sus archivos |
| `queda omitido: sin origen` / `sin idioma` | No lo dicen los nombres ni lo sabe ninguna base, y UMBRA lo exige | Nada: se reintenta a los 7 días, por si hay otro release |
| `Solo hay copias de mala calidad` | Los releases son CAM, HDTS, screeners, falsos 1080p… | Nada: se reintenta a los 7 días |
| `nada dice si es latino o castellano` | El audio es español, pero ni el nombre ni la pista dicen cuál | Escúchalo, elígelo en `/aportes` y envíalo |
| `Ningún torrent encaja` | Los hay, pero fuera de `UMBRA_CALIDADES` o sin idioma declarado | El mensaje da los motivos |
| `Varias obras se llaman «…»` | Homónimos | Indica el año; si también coincide, aporta el magnet en `aportes.txt` |
| `No se encontró «…» con ese año exacto` | En `aportes.txt` y en el workflow manual se busca por nombre, y Cinemeta la indexa con otro | Usa el que propone el mensaje («Proxies» para «En nombre de otro») |
| `No hay una ficha de UMBRA que coincida` | El sitio no la encuentra con ese nombre | Usa el workflow manual con el título de UMBRA y el magnet |
| `La cookie no tiene sesión activa` | UMBRA cerró la sesión | [Copia la cookie otra vez](umbra-aportar.md#cómo-copiar-la-cookie-tres-formatos-válidos) |
| `UMBRA no deja comprobar más torrents por ahora` | Cupo del sitio agotado. Dice cuánto pide esperar (`cupo` en el informe) | Nada: si cabía en la tanda ya se esperó; lo que falta entra en la siguiente |

**Re-run jobs** repite el código del commit original. Para probar un cambio recién
fusionado, usa **Run workflow**.

## Solo hay que pulsar RUN (o ni eso)

La lista de aportes vive en **`aportes.txt`**, en la raíz del repositorio:

```
título | año | magnet (opcional) | calidad (opcional)
El protegido | 2000 |
Dune | 2021 | magnet:?xt=urn:btih:…
```

- Se edita desde el navegador (lápiz → *Commit changes*) y **se ejecuta sola**:
  el workflow escucha los cambios de `aportes.txt` en `main`.
- O se pulsa **Actions → «Aportar torrents a UMBRA» → Run workflow** sin tocar
  nada: todos los campos tienen valor por defecto.
- También se envía a revisión, salvo con `UMBRA_MODO=auto`.
- Una cola vacía termina en verde y lo dice, sin fallar el workflow.
- En automático, una línea que UMBRA ya tenía no se vuelve a intentar, y una que no
  se pudo aportar espera 7 días. Con un magnet en la línea se prueba ya.

Valores por defecto de una ejecución en blanco: `auto-publicar`, en **1080p o 4K**,
años **1913–2037**, hasta **400** aportes y **3** versiones por título,
`aportes.txt` como cola.

## Lotes: varios magnets por ejecución

`UMBRA_MAGNETS` (o el campo «magnets» del workflow) acepta varios magnets a la
vez: uno por línea, separados por comas o por espacios. `UMBRA_MAX_APORTES`
fija el tope de la ejecución (400 por defecto).

Qué respeta un lote:

- Un magnet repetido (mismo BTIH) se aporta **una sola vez**.
- Cada magnet busca **su** ficha con el nombre del release (`dn`): se limpian
  resolución, códec, audio, grupo y se extrae el año. `UMBRA_TITULO` solo se
  usa cuando el magnet no trae nombre, o si hay un único magnet: entonces mandan
  el título y el año escritos a mano.
- Un fallo no detiene el resto, salvo que se cierre la sesión o se agote el cupo
  del sitio: seguir solo repetiría el error. El informe lista cada magnet con su ficha, su
  forma (`pack`), su borrador y su error.
- `UMBRA_ESPERA_MS` (1500 por defecto) espacia los aportes para no disparar el
  límite del sitio.
  `UMBRA_INSPECCION_MS` (180000) es lo máximo que se espera a cada inspección.
- Del magnet solo se guarda el BTIH y el `dn`: nunca las URLs de tracker ni
  claves de tracker privado.

Cada magnet abre una inspección (se espera hasta 180 s a que el servidor lea los
metadatos) y el sitio limita las peticiones: una tanda larga puede tener que
esperar a que se reponga el cupo.

## Versiones por título y calidad

El sitio admite **varias versiones de una misma ficha**: cada versión es un
magnet distinto con su calidad (`2160p`, `1080p`). No hay un número fijo
publicado; el aportador aplica esta regla:

| Situación | Qué hace |
| --- | --- |
| mismo BTIH dos veces | se aporta una sola vez (duplicado real) |
| misma ficha, misma calidad, otro magnet | se **omite** (`ya tiene 1080p en esta tanda`) |
| misma ficha, calidad distinta | se aporta, hasta `UMBRA_MAX_POR_OBRA` (3) por tanda |
| más de 3 calidades de la misma ficha | se omiten con su motivo en el informe |

**Solo 1080p y 4K.** `UMBRA_CALIDADES` vale `2160p,1080p` y los workflows lo llevan
fijo. Lo que no llega, o no dice su calidad, **no se aporta**: ni por búsqueda, ni a
mano, ni si ya estaba en un borrador. Tampoco, aunque el nombre diga 1080p:

- grabaciones de cine (CAM, HQCAM, HDTS, TS, telesync, telecine, PreDVD);
- screeners, y vídeo bueno con el audio grabado en el cine (`LiNE`, «audio de cine»);
- vídeo estirado desde menos resolución (DVDRip, VHSRip, `upscaled`);
- copias con anuncios de casas de apuestas (`1XBET`…);
- archivos cuyo nombre dice otra resolución que el torrent;
- archivos que pesan demasiado poco: menos de 0,8 Mbps en 1080p o 2,5 en 4K. Si la
  ficha no da la duración se supone corta (80 min; 20 en series), para no descartar
  uno bueno.

Son `grabacion_cine` y `mala_calidad` en el informe. Se prueba antes otro torrent del
título; una copia de cine que no lo dice y pesa lo normal no se puede detectar.

El informe cierra con `obras: [{work_id, calidades: [...]}]`, así que ves de un
vistazo cuántas versiones quedaron por título.

**Cuántos aportes por tanda: `.umbra-cantidad`.** El archivo `.umbra-cantidad` de
la raíz del repositorio lleva un número (por defecto 400): cambia ese número y
guarda, sin tocar el workflow ni las variables. `#` sirve para comentar. Si el
archivo no existe (o `UMBRA_TANDA_ARCHIVO` apunta a otro lado), manda
`UMBRA_MAX_APORTES`. El valor efectivo y de dónde salió quedan en el informe
(`maximo`, `maximo_origen`), y un valor absurdo se recorta a 1000.

**Tandas largas: 400 aportes.** `UMBRA_MAX_APORTES` vale por defecto **400** y el
job tiene 350 minutos. Para no perderlo todo si una tanda se alarga, existe
`UMBRA_TIEMPO_MAX_MIN` (300 suelto; **150** en el workflow, que dispara cada 3 h): al llegar, se deja de empezar aportes y se informa
(`detenido_por_tiempo`) con lo hecho y lo pendiente. Lo ya aportado queda en
`.umbra-estado.json`, así que la siguiente tanda sigue sin repetir.

**Meta acumulada de enviados: `UMBRA_META_ENVIADOS`.** Vale por defecto **400** y
cuenta solo los aportes **enviados a revisión** (no los borradores creados), sumando
lo hecho en cada tanda: el total se guarda en `.umbra-estado.json` (`meta.enviados`)
y el caché del workflow lo conserva entre ejecuciones. Mientras falte para la meta,
las tandas siguen: cada una intenta como máximo lo que falta (`.umbra-cantidad` o
`UMBRA_MAX_APORTES` sigue siendo el tope por tanda), y al alcanzar la meta el
aportador no crea aportes nuevos (los borradores pendientes confirmados en
`.umbra-enviar` tampoco se envían ya). El avance queda en el informe (`meta:
{ objetivo, enviados_tanda, enviados_acumulados, restantes, alcanzada }`), en el
resumen de la tanda y en `npm run umbra:estado`. Para empezar otra campaña se borra
el campo `meta` de `.umbra-estado.json`, o se fija `UMBRA_META_ENVIADOS=0` para
desactivarla y volver al comportamiento anterior.

**Rango de años: 1913–2037.** `UMBRA_ANIO_MIN`/`UMBRA_ANIO_MAX` filtran las
fichas antes de elegir: una película de 1905 o de 2040 no entra, y el
informe lo dice (`rango_anios.descartadas`). Una ficha sin año no se descarta.

## Película, serie o anime: lo decide la ficha

El aportador **no clasifica** el contenido por su cuenta; copia lo que dice la
ficha del catálogo:

| Dato | Origen | Uso |
| --- | --- | --- |
| Película / serie | `work.kind` de la búsqueda (`movie` o `series`) | decide cómo se arman los archivos |
| Temporada y episodio | catálogo de la ficha (`/api/aportes/opciones`) | cada archivo se cruza con un episodio real |
| Anime | **no hay campo propio** en lo observado | el sitio lo guarda como serie (o película); se aporta igual, con numeración absoluta |

En series y anime, cuando el nombre no trae `S01E02`, se usa la **numeración
absoluta** (`Anime - 12`, `[Subs] Serie 012`, `EP7`), descartando años y
resoluciones para no confundir `(2001)` o `1080p` con un capítulo. Ese número se
cruza con `absolute_number` del catálogo y, si no existe, con la temporada 1.

La ficha se elige en este orden. Un ID o un tipo distintos, o más de un año de
diferencia, la descartan:

1. Mismo ID de IMDb o TMDb, si la búsqueda lo trae.
2. Mismo título u original («Home Alone» → «Mi pobre angelito»), con el año exacto
   o uno de diferencia.
3. La **única** obra de ese año entre los resultados, por si está traducida sin su
   título original. El registro avisa y se queda en borrador aunque el modo sea
   `publicar`.

Si la ficha no coincide con seguridad, **no se aporta**: se informa y se pide
`UMBRA_WORK_ID` o un título más exacto.

## Qué implementa el repositorio

- `addon/umbra-release.js` — origen, procesado (`REMUX`, `Encode`), detección de
  fechas futuras, metadatos técnicos enriquecidos y episodios en nombres de archivo.
- `addon/umbra-origen.js` — origen de lo que no lo dice, por duración, tamaño y códec.
- `addon/umbra-audio.js` — consulta de pistas reales en RemuxDB y TorrentClaw con
  caché opcional persistente y detección de variantes de español.
- `addon/umbra-api.js` — cliente: rutas, `mapSeriesFiles`, `searchWorks`, `selectWork`,
  `pickWork`, `workExistingCoverage`, `buildFiles`, `buildTrack`, `technicalLabels`,
  `buildTechnical`, `construirTecnicaCompleta`, `buildContributionPayload`,
  `extraerRateLimit`, `inspectSource`, `checkDuplicate`, `createDraft`, `updateDraft`,
  `deleteDraft`, `submitDraft`, `readDraft`.
- `addon/umbra-sesion.js` — sellado y recuperación cifrada de sesión renovada,
  resolución de `UMBRA_COOKIE`/`UMBRA_COOKIE_FILE` y avisos de caducidad.
- `addon/umbra-cuota.js` — gobernador de cupo, lectura de `X-RateLimit-*`, ritmo
  adaptativo y persistencia del cooldown `429`.
- `addon/umbra-cache.js` — caché persistente en `.umbra-estado.json` para obras,
  inspecciones, duplicados, pistas de audio, rescates y backoff escalonado de «sin torrent».
- `addon/umbra-telemetria.js` — historial de tandas, ranking de proveedores,
  detección de fuentes débiles y diagnóstico del cuello de botella.
- `addon/umbra-descubrir.js` — descubrimiento inteligente (torrent-first, fuentes
  hispanas, cursores persistentes y descarte de años futuros).
- `addon/umbra-torrent.js` — búsqueda bilingüe en UMBRA, puntuación Pro, veto
  temprano por audio no español y lectura de archivos `.torrent` locales.
- `addon/umbra-borradores.js` — clasificación y rescate automático de borradores
  sin origen, detección de campos faltantes y corte temprano de paginación.
- `scripts/umbra-resumen.js` — resumen en Markdown del informe con diagnósticos Pro.
- `scripts/umbra-doctor.js` — diagnóstico operativo local y de red (`npm run umbra:doctor`).
- `scripts/umbra-estado.js` — panel y mantenimiento de `.umbra-estado.json` (`npm run umbra:estado`).
- `scripts/umbra-aportar-api.js` — flujo completo (`descubrir`, `simulacro`,
  `publicar`, `auto`, `auto-publicar`, `borradores`) con `--help`.
- La sonda (`scripts/umbra-sonda.js`) publica la lista de rutas `/api/…` y el
  contexto de las llamadas de escritura en cada ejecución, así que este
  documento se puede volver a comprobar sin sesión.

## Diagnóstico y estado desde la terminal

```bash
npm run umbra:doctor -- --sin-red           # revisión local (Node, cookie, cupo, caché, telemetría)
npm run umbra:doctor                        # añade sonda real a UMBRA, RemuxDB, CineCalidad y DonTorrent
npm run umbra:estado                        # panel completo de .umbra-estado.json
npm run umbra:estado -- --json              # salida estructurada para scripts
npm run umbra:estado -- --limpiar-sin-torrent  # resetea la lista de espera de «sin torrent»
npm run umbra:estado -- --reanudar-cupo    # levanta una pausa de 429 guardada
```

## Pendiente de confirmar con una sesión válida

Los nombres de los campos y los códigos de idioma de arriba salen del JavaScript
del sitio. Falta verlo responder a:

- `POST /api/mapeo/sugerir` y la corrección de un borrador guardado con `PUT`: su
  forma sale del JavaScript del sitio, no de una respuesta real;
- la inspección de un magnet y la creación de un borrador, también el de una obra
  nueva.
