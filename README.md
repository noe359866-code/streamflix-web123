# Magnetar

Aplicación web Node.js sin build: **buscador público de torrents con filtro estricto de audio en español**. No publica un addon de Stremio. La versión pública la fija [`package.json`](package.json) y se expone mediante `addon/web-version.js`.

## Alcance real del repositorio web

La portada `/` permite buscar por **nombre**, **ID TMDb** o **ID IMDb**, elegir película/serie y, en series, temporada y episodio. El autocompletado usa `/api/torrent-search/titles`; los resultados se pueden acotar localmente por texto, calidad, idioma, tamaño y **fuente**. La interfaz Magnetar usa una identidad oscura cinematográfica, logotipo PNG transparente y un pie común con `/legal`, `/terms`, `/privacy`, `/cookies` y `/dmca`. No muestra Discord, donaciones ni donaciones con cripto.

**No incluye la SPA de catálogo** ni un reproductor de iframes. Tampoco se exponen manifiesto de Stremio, instalación, configurador, catálogos, fichas `meta`, recursos `stream` ni las antiguas APIs de plataforma/bot/Cinemeta. Esas rutas responden **404**. Los módulos internos del motor, proveedores y configuración se conservan porque los necesita la búsqueda, las pruebas y las herramientas automatizadas de **Umbra**; conservarlos no vuelve a publicar sus rutas.

## Fuentes integradas y origen visible

El servidor consulta los adaptadores registrados, incluidos **Torrentio, FreeClaw, Peerflix, TorrentsDB, Magnetio, Comet, MediaFusion, LatinoBox, TorrentClaw, Meteor, Spanish Streams y StremThru Torz**, además de los índices torrent configurados. Los addons anidados se consultan internamente por HTTPS en `/stream/{type}/{id}.json` con IMDb; no se aceptan URLs de addons del usuario ni se vuelven a publicar sus manifiestos o configuradores.

Cada resultado web conserva `source` y `sources`. La tarjeta muestra el origen y el selector local permite filtrar por cualquier fuente, incluidos los resultados fusionados por infohash. Filtrar no repite las consultas. Si un proveedor falla, el diagnóstico marca la respuesta como parcial; integrar un adaptador no garantiza su disponibilidad externa.

## Filtro de idioma: strict

El filtro se aplica **sólo a la búsqueda pública** y es obligatorio:

- Se aceptan releases con audio detectado como `latino`, `castellano`, `espanol` o `spa`.
- Un release dual que incluya español y otro idioma sigue siendo válido.
- Se rechazan los que sólo declaran inglés u otro idioma y los que no tienen idioma identificado (`unknown`).
- Los parámetros `languages`, `providers` y `debrid` de la URL **no pueden relajar** esta política ni alterar las fuentes del servidor.
- El navegador vuelve a comprobar las etiquetas antes de mostrar una tarjeta: es una segunda defensa, no un sustituto del filtro del servidor.

Esta política no cambia los idiomas internos de Umbra. Allí siguen siendo válidos los modos condicionados, incluido `unknown` cuando el operador lo solicita explícitamente, y la posterior verificación de audio con RemuxDB/TorrentClaw.

## Ejecución local

Requisitos: Node.js **22** (`.nvmrc`; `package.json` admite >=18.17.0).

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm start
# http://localhost:3000
```

El servidor escucha en `0.0.0.0` y usa `PORT` (3000 por defecto). No hace falta ninguna clave para arrancar. Las fuentes de torrents y Cinemeta son externas: sin conexión o si degradan, la búsqueda puede devolver parcialidad, caché vacía breve o un error acotado; no inventa resultados.

Opcionalmente, una credencial TMDb del servidor mejora la resolución de obras; nunca se envía al navegador. Las variables de índices Torznab/Prowlarr/Jackett y de bases de audio son configuración privada del motor.

## Superficie HTTP pública

| Ruta | Contrato |
| --- | --- |
| `GET /` | Portada, buscador, fuentes y estado |
| `GET /legal` | Centro legal y estado de los datos del operador |
| `GET /terms` | Términos de uso |
| `GET /privacy` | Política de privacidad |
| `GET /cookies` | Cookies y almacenamiento local |
| `GET /dmca` | Procedimiento de notificación y contra-notificación |
| `GET /health` | `ok`, `service`, `version`, uptime, modo del limitador y `commit`/`revision` cuando Dokku proporciona `GIT_REV`; sin caché y exenta del límite por IP |
| `GET /api/status` | `ok`, `version`, `startedAtMs`, `nowMs` y `commit`/`revision`; alimenta el contador de la portada |
| `GET /api/torrent-search` | Búsqueda por `name`, `tmdb` o `imdb`, con `type` y episodios; aplica el filtro ES estricto |
| `GET /api/torrent-search/titles?q=…` | Sugerencias desde dos caracteres |
| `GET /api/metrics` | Sólo si se define `METRICS_TOKEN`; exige `Authorization: Bearer …` |

`/manifest.json`, `/configure`, `/stream/...`, `/catalog/...`, `/meta/...`, rutas tokenizadas y las antiguas rutas `/api/platforms`, `/api/bot/*`, `/api/cinemeta/*` y `/api/direct-sources` devuelven JSON 404 con `Cache-Control: no-store`. `/donation` y sus antiguos assets también responden 404. Una ruta estática inexistente cae en el 404 sencillo de `server.js`.

Los textos legales usan únicamente la marca pública Magnetar. **Razón social, domicilio, jurisdicción, contacto de privacidad y correo/agente DMCA están marcados como pendientes de confirmar**; deben completarse con datos verificables antes de dar por definitiva la documentación del operador.

Se conservan los límites por IP, presupuesto `REQUEST_BUDGET_MS`, cancelación, caché acotada, timeouts y cabeceras de seguridad/caché. La versión de `/health` y `/api/status` procede del **paquete web**, no de `addon/config.js`. Para distinguir contenido con la misma versión, ambos endpoints exponen el SHA de `GIT_REV` como `commit` corto y `revision` completa cuando la plataforma lo proporciona.

## Verificación

```bash
npm test                              # suite completa, sin fuentes externas reales
node scripts/http-smoke.js            # servidor + upstreams simulados, HTTP real
node scripts/beamup-check.js --offline
```

El smoke comprueba portada, páginas legales, salud, estado, búsqueda Nombre/TMDb/IMDb, autocompletado, español genérico/latino/castellano, un release dual, rechazo de inglés y `unknown`, saneado de trackers, intentos hostiles de cambiar la política y 404 de las rutas addon y de apoyo retiradas. Los fixtures de Torrentio, FreeClaw, Peerflix y StremThru Torz verifican atribución, `fileIdx` y una fusión que conserva todos los orígenes; `test/provider-integration.test.js` recorre todo el registro de addons. El smoke también comprueba el aviso DMCA expreso de que no se almacenan archivos de vídeo, torrents ni contenido multimedia, sin ocultar las cachés y los registros técnicos. Son respuestas simuladas, no una sonda de disponibilidad real. Los tamaños de los fixtures son deliberadamente distintos para no activar el antifraude de copias idénticas.

Para comprobar una instancia ya desplegada:

```bash
node scripts/beamup-check.js --strict https://TU-HOST
node scripts/beamup-live-version.js https://TU-HOST
```

## Despliegue y operación

- [Arquitectura y separación público/interno](docs/architecture.md)
- [Despliegue en Beamup/Dokku](docs/deploy.md)
- [Despliegue desde GitHub Actions](docs/beamup-actions.md)
- [Límites, caché, métricas y auditoría](docs/operations.md)
- [Herramientas internas de Umbra](docs/umbra-aportar.md)

`app.json` fija el healthcheck de arranque en `/health`. Los workflows usan `WEB_URL`, no `ADDON_URL`; no instalan ni ejecutan `stremio-addon-linter` para validar esta web. El motor histórico y su documentación de proveedores se mantienen como referencia interna, no como instrucciones de instalación pública.

Para el despliegue automático, guarda `BEAMUP_GH_TOKEN` en **Settings → Secrets and variables → Actions** como secreto del repositorio. El token clásico necesita `admin:public_key`; el fine-grained necesita el permiso de cuenta **Git SSH keys → Read and write**. La guía completa está en [docs/beamup-actions.md](docs/beamup-actions.md).

## Seguridad y privacidad

La CSP no permite scripts inline ni conexiones de terceras partes desde el navegador, y ya no incluye excepciones de Ko-fi. Los resultados se insertan con `textContent`; no se aceptan URLs de proveedores como HTML. Los magnets públicos se reconstruyen con trackers permitidos y se eliminan credenciales o destinos privados. Las métricas y los logs de auditoría no publican IPs en claro, tokens ni consultas completas; define `METRICS_TOKEN` y `AUDIT_IP_SALT` en el servidor. La música es opcional y sólo comienza con su propio control; como máximo recuerda el silencio en `localStorage`, nunca la reproducción entre cargas. Los detalles están en `/privacy` y `/cookies`.
