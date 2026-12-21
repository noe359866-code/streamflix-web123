# Rate limiting, monitorización y auditoría

## Rate limiting de entrada

Antes había un único contador en memoria por proceso: 80 peticiones cada
10 segundos por IP, sin distinguir rutas. Ahora hay un limitador por
categoría con ventana deslizante ponderada (contadores de la ventana actual
y de la anterior), cabeceras `RateLimit-Limit`, `RateLimit-Remaining`,
`RateLimit-Reset` y un `Retry-After` calculado hasta que la cuota vuelve a
permitir una petición. Las peticiones rechazadas también cuentan en su
ventana: reintentar en bucle no sale gratis, aunque el castigo decae con la
ventana. Todos los límites son por IP de cliente (ver la nota sobre
`TRUSTED_PROXY_CIDRS` en el README) y se aplican además un límite global y
el de la categoría:

| Categoría | Rutas | Por defecto | Variable |
| --- | --- | --- | --- |
| `global` | todas las de la API | 240/min | `RATE_LIMIT_GLOBAL_PER_MIN` |
| `stream` | `.../stream/movie|series/...`, `/api/torrent-search` | 30/min | `RATE_LIMIT_STREAM_PER_MIN` |
| `catalog` | `.../catalog/...`, `manifest.json`, `/api/platforms`, `/api/cinemeta/`, `/api/torrent-search/titles` | 120/min | `RATE_LIMIT_CATALOG_PER_MIN` |
| `metrics` | `/api/metrics` | 30/min | `RATE_LIMIT_METRICS_PER_MIN` |
| `static` | estáticos del servidor local (`server.js`) | 600/min | `RATE_LIMIT_STATIC_PER_MIN` |
| `default` | cualquier otra ruta de la API | 120/min | `RATE_LIMIT_DEFAULT_PER_MIN` |
| — | `/health` | exento | — |

Notas:

- En IPv6 la clave es el prefijo `/64`, no la dirección completa: las
  direcciones de privacidad rotan dentro de ese prefijo y limitar por
  dirección permitiría evadir el límite. En una casa, todos los dispositivos
  comparten ese `/64` (y tras un NAT, la misma IPv4): los límites están
  pensados para varios clientes humanos detrás de la misma IP.
- `/api/torrent-search` (buscador de `/`) reutiliza la caché y la tarea
  compartida por obra resuelta (`tipo`, IMDb y S/E): respuestas limpias con
  resultados `s-maxage=900`, vacíos limpios `s-maxage=60`, y siempre `no-store`
  cuando alguna fuente falla (`stats.degraded`) o ninguna responde (`503/504`).
  `/api/torrent-search/titles` solo consulta los catálogos de búsqueda de
  Cinemeta a partir de 2 caracteres (`s-maxage=300`).
- En la plantilla de **Beamup**, nginx declara `200/302` durante 2 h como
  valor por defecto, pero respeta `Cache-Control`, `X-Accel-Expires`,
  `Set-Cookie` y `Vary: *` (la configuración efectiva no está verificada aquí).
  Las respuestas cacheables pueden evitar tráfico repetido al proceso; las
  respuestas de la app con `no-store` llevan `X-Accel-Expires: 0` y no se
  guardan por defecto. Un rechazo `429` no entra en la regla `200/302` y cada
  despliegue reinicia los contadores en memoria.
- En Beamup, si el socket es privado y llega una cadena `X-Forwarded-For`
  válida, la detección automática usa la IP real sin configurar CIDRs. Si falta
  esa cadena, el límite usa la IP del proxy y puede ser global del proceso;
  `TRUSTED_PROXY_CIDRS` permite ajustar la confianza para otros proxies. Ver
  [deploy.md](deploy.md).
- `/health` está exento a propósito: es lo que sondea la monitorización
  externa y no consulta ninguna fuente. Si un atacante lo inunda, es una
  respuesta JSON estática barata; la primera línea ahí es el límite del
  borde/WAF de la plataforma, no este contador.
- `RATE_LIMIT_DISABLED=1` desactiva el limitador. Es una salida de
  emergencia del servidor (variable privada), no un ajuste de producción.
- Sin socket identificable (llamadas internas del propio proceso) no se
  limita, igual que antes. En despliegue real el socket siempre existe.

## Protección distribuida entre instancias

El limitador funciona igual con dos almacenes:

1. **Memoria** (por defecto): contadores dentro del proceso. Cada instancia
   o proceso caliente limita por separado; en serverless, varias instancias
   en paralelo multiplican el límite efectivo.
2. **Redis vía REST** (distribuido): si se definen
   `UPSTASH_REDIS_REST_URL` y `UPSTASH_REDIS_REST_TOKEN` (o sus equivalentes
   `KV_REST_API_URL` / `KV_REST_API_TOKEN`), todas las
   instancias comparten los contadores en ese Redis. Cada comprobación es
   una sola petición pipeline (`INCR` de la ventana actual, `GET` de la
   anterior, `PEXPIRE`), con timeout de 750 ms por defecto
   (`RATE_LIMIT_STORE_TIMEOUT_MS`, 50–5000).

### Coste en Upstash: por qué no gasta comandos en tráfico normal

Cada categoría consumida en Redis cuesta 3 comandos facturables
(`INCR` + `GET` + `PEXPIRE`) y una petición de API consume dos categorías
(`global` + la de su ruta): **6 comandos por petición** si se consultara
siempre. Con la cuota gratuita de 500K comandos/mes (~16K/día) una web con
tráfico normal la agotaría en horas y cualquier comando adicional se cobra
como Pay-as-you-go.

Para evitarlo el limitador usa dos pasos:

1. **Contador local por instancia** (sin red): todas las peticiones se
   cuentan primero aquí. Mientras el cliente esté lejos de su límite, la
   petición se acepta **sin gastar ningún comando**.
2. **Contador compartido solo cerca del umbral**, con
   `RATE_LIMIT_REMOTE_MARGIN` (por defecto **10**): cuando el contador
   local está a menos de 10 del límite, se consulta Redis (3 comandos por
   categoría) y se suma el consumo de otras instancias. El margen se mide
   en peticiones, no en porcentaje. Con `0` se consulta justo al nivel del
   límite; valores altos comprueban antes (más comandos, menos desfase
   entre instancias). Por encima del límite local no se consulta nada: la
   decisión de rechazar ya es definitiva, así que un cliente en bucle no
   fuerza peticiones a Redis. El consumo propio ya enviado a Redis se
   descuenta para no contarlo dos veces.

Compromiso y límites de este diseño:

- El coste real es proporcional a las *peticiones que se acercan al umbral*,
  no al tráfico total. Rechazos ya decididos en local, `/health` y las
  peticiones de clientes normales no generan comandos.
- Mientras un cliente está a más de `RATE_LIMIT_REMOTE_MARGIN` del límite,
  cada instancia decide con su contador local. Si el mismo cliente reparte
  peticiones entre varias instancias calientes, el total permitido puede
  superar el límite global hasta en `margen × instancias` por ventana. Es el
  precio de no gastar 3 comandos por petición; para abuso volumétrico la
  primera línea sigue siendo el WAF/límites del borde. Baja el margen (o
  pon `0`) si prefieres exactitud distribuida a costa de más comandos.
- Cerca del umbral sí se suma el consumo compartido y el rechazo es exacto:
  un cliente que agota el límite en una instancia lo ve agotado en las demás
  en cuanto se acerca, no al superarlo.
- El contador local se reinicia si la plataforma recicla la instancia (por ejemplo, tras un despliegue en Beamup); la primera petición de
  un cliente en una instancia nueva empieza desde cero, igual que en el modo
  solo-memoria.

Si el almacén distribuido falla o la configuración es inválida, el limitador
**cae al almacén local de esa instancia** en vez de dejar pasar todo o
tumbar el servicio, y emite un evento de auditoría
`rate_limit.store_error` (como mucho uno por minuto; el total real queda en
los contadores de `/api/metrics`). Es un compromiso deliberado: una caída de
Redis degrada la protección a «por instancia» pero no provoca una caída del
addon. Si prefieres cortar el tráfico antes que servir sin límite global,
pon el límite en el WAF del borde y trata `store_error` como alerta crítica.

Cómo comprobar el modo activo sin acceder al servidor: `GET /health`
responde con `rateLimit: { mode: "memory" | "distributed", distributed:
true|false }`. `/api/metrics` incluye `rateLimit.stats.remoteChecks` (cuántas
veces se consultó Redis en esa instancia) para ver el gasto real. Las pruebas automáticas usan un almacén compartido falso y
un `fetcher` simulado para la REST API; no prueban un Redis real ni la
capacidad multiinstancia en producción — eso sigue pendiente de una prueba
en staging con el Redis real antes de afirmar cifras.

## Monitorización externa

- **Disponibilidad:** sondea `GET /health` desde un servicio externo
  (intervalo de 30–60 s). Espera HTTP 200 con `ok: true`. Si además quieres
  vigilar que el modo distribuido sigue activo, alerta cuando
  `rateLimit.distributed` no sea `true` en producción.
- **Métricas:** `GET /api/metrics` devuelve uptime, memoria del proceso,
  límites configurados y contadores del limitador de **esa instancia**
  (permitidas/rechazadas por categoría, errores del almacén, usos del
  fallback local y `remoteChecks`, las consultas a Redis de esa instancia). Sin `METRICS_TOKEN` configurada, la ruta responde 404
  (no existe para el público). Con token, exige `Authorization: Bearer …`
  (comparación en tiempo constante) y está limitada a 30/min por IP.

  ```bash
  curl -H "Authorization: Bearer $METRICS_TOKEN" https://TU-PROYECTO/api/metrics
  ```

  Ojo: en modo distribuido los contadores de `/api/metrics` son de la
  instancia que responde, no globales. Para totales globales hay que
  agregar las métricas de cada instancia o consultar directamente las
  claves del Redis / la analítica de la plataforma.
- **Alertas sugeridas:** `/health` distinto de 200 en dos sondas seguidas;
  `rateLimit.distributed != true` en producción; `storeErrors` creciente;
  pico de `denied` en `stream` (posible abuso o un cliente legítimo mal
  configurado compartiendo IP); `metrics.unauthorized` repetido.

## Auditoría

Los eventos de seguridad se escriben como una línea JSON por evento en la
salida del proceso (pensado para que la plataforma los reenvíe a un
colector externo; el código no hace ninguna llamada de red):

```json
{"ts":"2026-12-08T06:42:54.317Z","level":"audit","service":"magnetar","event":"rate_limit.denied","ipHash":"fd3fb1148faacb1d","requestId":"…","category":"static","status":429,"limit":1,"remaining":0,"retryAfterMs":35683,"rateLimitMode":"memory","method":"GET"}
```

Eventos: `rate_limit.denied` (429 de entrada, con categoría, límite,
`Retry-After` y modo), `rate_limit.store_error` (fallo del almacén
distribuido, degradado a local) y `metrics.unauthorized` (acceso a
`/api/metrics` sin credencial válida). Cada petición acepta un
`X-Request-Id` entrante bien formado (o genera uno) y lo devuelve en la
respuesta; los eventos lo incluyen para correlacionar con los logs de la
plataforma.

Privacidad: nunca se registran IPs en claro, tokens de configuración, URLs
completas ni queries. La IP se guarda como hash truncado; define
`AUDIT_IP_SALT` (secreto del servidor) para que el hash no se pueda
recalcular fuera. `AUDIT_LOG=off` desactiva la emisión. La retención y el
reenvío dependen de tu colector/plataforma, no del repositorio. Ejemplo
para contar rechazos por categoría desde un volcado de logs:

```bash
grep '"event":"rate_limit.denied"' app.log | jq -r .category | sort | uniq -c
```

## Servicios debrid y límites de salida

La mejora debrid (ver [debrid.md](debrid.md)) no crea rutas nuevas: sigue
entrando por la categoría `stream` del rate limiting de entrada. Sus
llamadas a los servicios salen por el scheduler de transporte compartido
(24 operaciones simultáneas por proceso, máx. 4 por origen, cola de 256)
y están acotadas por el plazo de 15 s de la mejora en `sources.js` y el
timeout de transporte de 8 s por petición. Además, cada credencial tiene
su propio límite de 30 mejoras por minuto y servicio (ventana deslizante
por instancia, indexada por SHA-256 de la credencial; al superarlo, ese
servicio se salta con `RATE_LIMITED` en el diagnóstico interno). Las
respuestas `/stream` de configuraciones con debrid se sirven `no-store`
(sin caché CDN ni en memoria) y su clave de caché en memoria es un hash
del token. Los fallos de un servicio debrid no emiten eventos de auditoría
de seguridad ni aparecen en `/api/metrics`: quedan en el `diagnostics`
interno de la petición (solo códigos de error genéricos, nunca claves) y
degradan a los streams torrent sin tocar. No hay variables de entorno de
debrid: la credencial la aporta cada usuario en su token de instalación,
así que no se configura en el servidor (a diferencia de `TORZNAB_URL`).

## Presupuesto absoluto y diagnóstico de respuestas vacías (0.0.9)

`handleApiRequest` envuelve toda la ruta en `waitForAbort`, no sólo en los transportes
que cooperan con la señal. Al agotarse `REQUEST_BUDGET_MS`, si el cliente sigue
conectado, el envoltorio escribe `504` con `code: "UPSTREAM_TIMEOUT"`, `no-store`,
`X-Accel-Expires: 0` y `Retry-After: 15`; en streams incluye `streams: []`, en
catálogos `metas: []` y en fichas `meta: null`. Si ya había cabeceras, cierra la
respuesta en vez de cambiar un status que ya se envió. Una desconexión real no
intenta escribir un error sin destinatario.

Cada timeout emite `api.request_timeout` con `requestId`, `status`, `method` y
`routeType` (`stream`, `catalog`, `meta` u `other`). Estos campos pasan por la
lista cerrada de `audit.js`: no se registran el token de la ruta, queries ni URLs.
Para investigar un 520, correlacionar ese evento con la hora y el `X-Request-Id`
aporta evidencia del origen; un 520 del borde sin este evento puede ser anterior a
la app y necesita los logs del proxy.

La cancelación escucha `aborted` en la petición y `close` prematuro en la
respuesta. No usa el `close` normal de `IncomingMessage`, que puede emitirlo una
petición ya leída por completo. `test/request-optimizations.test.js` reproduce el
antiguo cuelgue con HTTP real y comprueba que ahora siempre hay status y cuerpo.

Como optimizaciones independientes, el manifiesto inicia Nuvio y TMDb a la vez y
`cinemeta-meta.js` comparte la ficha entre streams/ratings/buscador. El benchmark
local reproducible es:

```bash
node scripts/benchmark-request-latency.mjs
# Comparar con un archive de la base, sin red real:
node scripts/benchmark-request-latency.mjs /ruta/a/la/base
```

Con 60 ms simulados por fuente, la mediana del manifiesto fue 125,8 ms en `eb9f562`
y 65,4 ms en esta revisión; el stream con ratings pasó de dos descargas de
Cinemeta a una. Son medidas herméticas de los mecanismos, no TTFB de producción.

## Límite de manifiesto para instalar en Stremio (0.0.11)

Stremio no sólo comprueba que `/manifest.json` sea JSON válido: su API de
`addonCollection` también rechaza manifiestos de más de **8192 bytes**. Las
listas dinámicas de Nuvio/TMDb y sus opciones de género pueden superar ese
límite aunque `stremio-addon-linter` acepte el documento; el cliente puede
mostrar entonces un error genérico al añadir el addon.

`addon/manifest.js` mide `JSON.stringify(manifest)` con `Buffer.byteLength`.
Si el documento supera el límite, retira primero `options`/`optionsLimit` de
los extras **opcionales** y después omite catálogos desde el final hasta que
cabe. Los extras obligatorios conservan sus opciones, la entrada original y
las cachés de los proveedores no se mutan, y si no quedan catálogos también se
retira el recurso `catalog`. Un manifiesto que ya cabe se entrega sin cambios.
Cuando hay compactación, la respuesta usa `no-store` para no fijar esa versión
degradada en nginx. Si no hay errores de Nuvio/TMDb ni claves privadas, añade
`X-Magnetar-Manifest-Compacted: 1`: el preflight acepta ese `no-store`
intencionado, pero sigue rechazando un manifiesto incompleto por caída de un
proveedor. Si ni siquiera la base puede caber, se devuelve HTTP 500 con
`no-store` en lugar de publicar un manifiesto que Stremio rechazaría.

El preflight comprueba el tamaño además del linter:

```bash
node scripts/beamup-check.js --offline
node scripts/beamup-check.js --strict https://7e2a912be9c9-magnetar.baby-beamup.club
```

En modo `--strict`, las versiones de `/health` y `/manifest.json` deben
coincidir con el commit; así se detecta una copia antigua del borde aunque el
contenedor nuevo ya esté activo. El workflow de Beamup repite esa comprobación
completa durante los cinco minutos de espera previstos.

`test/manifest-size.test.js` fija los casos límite y dos variantes HTTP: uno
grande que antes generaba 120650 bytes y ahora mide 8118, y otro pequeño que
conserva sus opciones. El workflow `fanpelis-latency.yml` también sonda en vivo
el manifiesto con Nuvio activado/desactivado y los estáticos, informando los
bytes JSON y si superan 8192. Si Stremio sigue
mostrando error después de actualizar, abrir el enlace HTTPS directamente y
comprobar que termina en `/manifest.json`, que devuelve la versión nueva y que
su tamaño no supera 8192 bytes; para una configuración personal, no compartir
el token porque puede contener claves.

## Variables de entorno nuevas

| Variable | Efecto |
| --- | --- |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` (o `KV_REST_API_URL` / `KV_REST_API_TOKEN`) | Activa el limitador distribuido en Redis |
| `RATE_LIMIT_STORE_TIMEOUT_MS` | Timeout de cada comprobación distribuida (50–5000, defecto 750) |
| `RATE_LIMIT_REMOTE_MARGIN` | Peticiones que faltan para el límite antes de consultar Redis (0–100000, defecto 10; más alto = más comandos y menos desfase) |
| `RATE_LIMIT_GLOBAL_PER_MIN`, `RATE_LIMIT_STREAM_PER_MIN`, `RATE_LIMIT_CATALOG_PER_MIN`, `RATE_LIMIT_METRICS_PER_MIN`, `RATE_LIMIT_STATIC_PER_MIN`, `RATE_LIMIT_DEFAULT_PER_MIN` | Límites por categoría (enteros 1–100000; fuera de rango se ignora la variable) |
| `RATE_LIMIT_DISABLED=1` | Desactiva el limitador (emergencia) |
| `METRICS_TOKEN` | Habilita `/api/metrics` y fija el Bearer exigido |
| `AUDIT_IP_SALT` | Sal del hash de IPs en auditoría |
| `AUDIT_LOG=off` | Silencia los eventos de auditoría |
| `REQUEST_BUDGET_MS` | Tope de tiempo por petición (1000–120000, defecto 24000). Al agotarse responde 504 (o 503 en fallos de fuente) en vez de que la plataforma corte |
| `PUBLIC_ORIGIN` | Origen público fijo (`https://addon.example`) cuando el proxy no expone el dominio en `Host`/`X-Forwarded-Host`; en producción se rechazan IPs privadas y `.localhost`/`.local`/`.internal`, y en desarrollo se permite un origen local explícito |
| `CLIENT_IP_HEADER` | Cabecera con la IP real que escribe la plataforma. Sin ella solo cuenta el socket y `X-Forwarded-For` de `TRUSTED_PROXY_CIDRS` |
| `BEAMUP_GH_TOKEN` | **Sólo CI**: secreto del repositorio que usa `.github/workflows/beamup-deploy.yml` para registrar y revocar la clave SSH efímera del despliegue. Nunca se pasa al proceso de la app |

Siguen pendientes, y este cambio no los resuelve: configurar el Redis real
en producción y medir con carga multiinstancia en staging, agregar las
métricas entre instancias si se necesitan totales globales, y la primera
línea de defensa en el borde (WAF/límites del proveedor) contra tráfico
volumétrico, que ningún limitador por IP en la función puede absorber.

## Despliegue

Consulta las configuraciones y límites de Beamup en
[docs/deploy.md](deploy.md). Allí también está la matriz de variables de
entorno por host.
