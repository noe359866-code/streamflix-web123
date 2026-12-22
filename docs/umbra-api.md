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

Una **redirección** o un **401** significan sesión caducada: nada de lo demás
importa hasta arreglarlo.

## Flujo

1. **Ficha del catálogo**

   ```http
   GET /api/aportes/obras/buscar?q=<título>&page=1&locale=es&phase=fast&plots=visible
   → { results: [{ id, title, year, kind, ... }], has_more, pending_enrichment }
   ```

   `GET /api/aportes/opciones?q=&work_id=<id>` devuelve el detalle de una ficha
   (temporadas, episodios y `limits.files`).

2. **Inspección del magnet** (no descarga el vídeo; busca pares que compartan la
   lista de archivos)

   ```http
   POST /api/aportes/fuente/verificar
   { "kind": "torrent", "identifier": "<btih de 40 hex>" }
   → { job: { id, state } }        # queued | running | complete | unavailable

   GET  /api/aportes/torrent/trabajos/<job>
   → { job: { state, inspection: { id, source, files: [{ path, size_bytes }],
                                   metadata_verified } } }
   ```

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
    "source": "unknown",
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
    "audio": [{ "language": "es", "format": "", "channels": "", "track_kind": "main", "forced": false, "accessibility": false }],
    "subtitles": []
  },
  "notes": ""
}
```

Reglas que aplica el propio asistente y que el aportador replica:

- En **películas** con más de un vídeo en la fuente, solo uno puede ir incluido.
- Los archivos que no son vídeo van excluidos con su `exclusion_reason`.
- En **series** cada archivo necesita `episodes` (`season`/`episode`) y
  `mapping_confirmed: true`.
- `target_version_id` solo aparece cuando `kind` no es `version`.

## Comprobado en el runner

Con el secreto `UMBRA_COOKIE` actualizado, la sonda (que corre en cada push a los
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
| `publicar` | Crea el borrador y lo envía a revisión | Borrador + envío |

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
| `unico` | un solo vídeo | una versión, ese archivo |
| `serie` | ficha de serie o varios nombres con `S01E02` / `1x02` / `Temporada 2 Episodio 5` | un aporte con todos los archivos, cada uno con su episodio del catálogo |
| `partes` | `CD1/CD2`, `Disc1/2`, `Parte 1/2` | **no** se aporta: UMBRA espera un archivo por versión |
| `lote-peliculas` | cada vídeo en su propia carpeta | un aporte **por película**, buscando su ficha por el nombre de la carpeta |
| `multiples-versiones` | varios vídeos del mismo título | se aporta el mejor (calidad, códec, tamaño) y se excluyen los demás |

Detalles que importan:

- En `serie`, un episodio que **no está en el catálogo** se excluye del aporte y
  se informa (`report.pack.episodios.fuera`): no se declara una correspondencia
  que no existe.
- En `lote-peliculas` con `UMBRA_PACK=dividir`, cada película busca su ficha con
  el nombre de la carpeta (sin el año en el texto de búsqueda) y necesita una
  coincidencia razonable; si no la hay, ese archivo se informa y no se aporta.
- Los extras, samples y tráilers nunca ganan la elección del vídeo principal.

## Qué implementa el repositorio

- `addon/umbra-api.js` — cliente: rutas, `buildFiles`, `buildTrack`,
  `buildTechnical`, `buildContributionPayload`, `inspectSource`, `checkDuplicate`,
  `createDraft`, `updateDraft`, `submitDraft`, `readDraft`.
- `scripts/umbra-aportar-api.js` — flujo completo (`descubrir`, `simulacro`,
  `publicar`) con la cookie del secreto `UMBRA_COOKIE`.
- La sonda (`scripts/umbra-sonda.js`) publica la lista de rutas `/api/…` y el
  contexto de las llamadas de escritura en cada ejecución, así que este
  documento se puede volver a comprobar sin sesión.

## Pendiente de confirmar con una sesión válida

- Los **valores** admitidos de `technical.resolution`/`source`/`processing` y de
  `audio[].language` (`es`, `es-419`, `latino`…). El script envía `1080p` y `es`
  y el sitio responde `422` con el detalle si no encaja.
- Las claves exactas de cada pista en el formulario (`data-track-key`), que el
  aportador rellena con `language`, `format`, `channels`, `track_kind`, `forced`
  y `accessibility`.
