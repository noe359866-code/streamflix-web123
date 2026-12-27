# Operación: límites, caché, timeouts, métricas y auditoría

Este documento describe la **entrada pública web**. El router histórico conserva clasificación y comportamiento internos para pruebas/herramientas, pero `server.js` no lo monta.

## Rutas y rate limiting

El limitador usa una ventana deslizante ponderada sobre la ventana actual y la anterior. Las peticiones rechazadas también consumen cuota. Devuelve `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` y, al rechazar, `Retry-After` y HTTP 429.

| Categoría | Entrada pública | Defecto | Variable |
| --- | --- | --- | --- |
| `global` | API pública, además de la categoría específica | 240/min | `RATE_LIMIT_GLOBAL_PER_MIN` |
| `stream` | `/api/torrent-search` | 30/min | `RATE_LIMIT_STREAM_PER_MIN` |
| `catalog` | `/api/torrent-search/titles`, `/api/catalog` y `/api/media-search` | 120/min | `RATE_LIMIT_CATALOG_PER_MIN` |
| `metrics` | `/api/metrics` | 30/min | `RATE_LIMIT_METRICS_PER_MIN` |
| `default` | `/api/status` | 120/min | `RATE_LIMIT_DEFAULT_PER_MIN` |
| `static` | Archivos y 404 estáticos de `server.js` local | 600/min | `RATE_LIMIT_STATIC_PER_MIN` |
| — | `/health` | exento | — |

En Cloudflare los archivos existentes de `dist/` los sirve Workers Assets; por tanto, el límite `static` se aplica al servidor local y al Worker, no a cada asset cacheado en el borde. Las APIs y los 404 dinámicos sí pasan por el limitador del Worker.

`addon/rate-limit.js` conserva `classifyInboundRoute` para el motor interno y añade `classifyWebInboundRoute` para esta allowlist. Las rutas addon retiradas se rechazan antes de consultar fuentes; no deben usarse como endpoint alternativo.

Límites por IP de cliente:

- IPv4 usa la dirección; IPv6 agrupa por prefijo `/64` para evitar rotación de direcciones de privacidad.
- `TRUSTED_PROXY_CIDRS` define qué proxies pueden aportar `X-Forwarded-For`; `CLIENT_IP_HEADER` permite una cabecera explícita de la plataforma.
- En Cloudflare Workers la IP del cliente se toma de `CF-Connecting-IP`, que la plataforma escribe y no se puede suplantar tras el proxy, sin necesidad de `TRUSTED_PROXY_CIDRS`. Si usas otro proxy o dominio, Configura `CLIENT_IP_HEADER` con la cabecera de IP correspondiente o `TRUSTED_PROXY_CIDRS` para el proxy de confianza; si falta, todos los clientes pueden compartir la IP del proxy. Verifica la cabecera efectiva antes de endurecer los límites.
- `RATE_LIMIT_DISABLED=1` es una salida de emergencia, no una configuración recomendada de producción.

## Memoria y Redis distribuido

1. **Memoria (defecto):** contadores por proceso. Varias instancias multiplican el límite efectivo y un despliegue reinicia los contadores.
2. **Redis REST:** define `UPSTASH_REDIS_REST_URL` y `UPSTASH_REDIS_REST_TOKEN`, o `KV_REST_API_URL` y `KV_REST_API_TOKEN`, para compartir contadores.

Para no gastar comandos Redis en tráfico normal, cada instancia cuenta primero en memoria. Sólo cerca del umbral consulta el almacén compartido:

- `RATE_LIMIT_REMOTE_MARGIN` defecto **10** peticiones; rango 0–100000.
- Cada comprobación remota usa pipeline `INCR` + `GET` + `PEXPIRE`.
- Lejos del umbral, una petición repartida entre instancias puede superar el total hasta aproximadamente `margen × instancias`; es el compromiso por no consultar Redis en cada petición.
- `RATE_LIMIT_STORE_TIMEOUT_MS` defecto **750 ms**, rango 50–5000.
- Si Redis falla o la configuración es inválida, se degrada al límite local y se emite `rate_limit.store_error`; no se desactiva el limitador.

`/health` informa `rateLimit: { mode, distributed }`. `/api/metrics` incluye estadísticas de la instancia, incluidos `remoteChecks`, errores y usos del fallback. Las pruebas usan un almacén simulado; no certifican un Redis real ni capacidad multiinstancia en producción.

## Caché y cabeceras de búsqueda

La caché en memoria es por proceso y está acotada por entradas/bytes:

- `RESPONSE_CACHE_MAX_ENTRIES` y `RESPONSE_CACHE_MAX_BYTES` (defecto 8 MiB).
- Resultados limpios: `Cache-Control: public, max-age=0, s-maxage=900, stale-while-revalidate=900`; TTL interno 15 min.
- Vacío limpio: `s-maxage=60`, `stale-while-revalidate=120`; TTL interno 60 s.
- Sugerencias: `max-age=60`, `s-maxage=300`, `stale-while-revalidate=900`.
- Respuesta degradada, error, timeout o ruta retirada: `no-store`; no se guarda como éxito.

La clave de búsqueda incluye obra, episodio, fuentes/idiomas/calidades internos y, cuando la petición usa `strictSpanish`, un marcador **`spanish-strict`**. La web pública no activa `strictSpanish` por defecto: usa filtros opcionales de `languages`/`qualities`, que no marcan la caché como strict. Una respuesta strict no se reutiliza como respuesta interna flexible ni viceversa. El filtrado final por idioma estricto se hace antes de guardar/entregar: `unknown`, vacío, inglés sólo y otros idiomas sólo no pueden reaparecer por una caché antigua.

`/health`, `/api/status` y `/deploy-revision.json` usan `no-store`; las dos primeras también declaran `X-Accel-Expires: 0` desde la aplicación. `/api/media-search` usa caché privada del navegador durante 60 s y una caché de proceso de 5 min para coalescer consultas equivalentes; los errores usan `no-store`. Además, el proxy tiene cuota local por proveedor: iTunes 18 llamadas/minuto (cada búsqueda de audio puede hacer dos), Steam y Open Library 30 llamadas/minuto. Al agotarla responde 429 con `Retry-After`; estos contadores son por instancia y no equivalen a una cuota global entre Workers. HTML estático usa `no-cache`; assets `public, max-age=300`. Los estáticos comprimibles y las respuestas JSON con variantes declaran `Vary: Accept-Encoding`. `sendJsonPayload` negocia gzip y traduce la política de caché a `X-Accel-Expires` cuando corresponde.

En Cloudflare la red sirve los estáticos y puede aplicar su propia caché; las cabeceras declaradas por el Worker deben revisarse con el deploy efectivo. No se debe afirmar que la red guarda o ignora una respuesta sin inspeccionar el deploy efectivo. La meta SHA de la portada y `deploy-revision.json` permiten detectar una mezcla de artefactos anterior y nuevo.

## Presupuesto absoluto y timeouts

`handleWebApiRequest` envuelve toda la petición pública en un único contexto de cancelación y presupuesto:

- `REQUEST_BUDGET_MS`: 1000–120000 ms, defecto **24000**.
- Transportes, esperas compartidas y tareas descontan del mismo plazo.
- Se cancelan al agotarse el presupuesto o cuando el cliente se desconecta; se escucha `aborted` y el `close` prematuro de la respuesta, no el `close` normal de una petición ya leída.
- Si el presupuesto se agota y el cliente sigue conectado, se responde **504** con `code: "UPSTREAM_TIMEOUT"`, `Cache-Control: no-store`, `X-Accel-Expires: 0`, `Retry-After: 15` y `X-Request-Id`.
- Si ya se enviaron cabeceras, se cierra la respuesta en vez de intentar cambiar el status.
- Un fallo de fuentes sin respuesta útil puede producir 503; un timeout se distingue como 504. No se convierte un fallo en una lista vacía cacheable.

Cada timeout emite `api.request_timeout` con `requestId`, status, método y `routeType: "web"`. No registra query, tokens ni URLs completas. Las pruebas de timeout usan HTTP real y transporte controlado; no miden la latencia de proveedores reales.

## Monitorización

- **Salud:** sondea `GET /health` cada 30–60 s; espera 200, `ok: true`, `service`, `version` y modo del limitador. Está exento del limitador por IP. En Cloudflare Workers publica `commit` (siete caracteres) y `revision` (SHA completo) desde la identidad generada durante el build; `GIT_REV` conserva prioridad en runtimes legacy.
- **Estado de la web:** `GET /api/status` devuelve `ok`, `version`, `startedAt`, `startedAtMs`, `now`, `nowMs`, `uptimeSeconds` y `commit`/`revision` cuando la plataforma proporciona un SHA válido. En Cloudflare se compara además con `/deploy-revision.json` y la meta SHA de `/`.
- **Métricas:** sin `METRICS_TOKEN`, `/api/metrics` responde 404. Con token, exige `Authorization: Bearer …`, comparación en tiempo constante, y responde 401 con `WWW-Authenticate: Bearer` si falta o no coincide.

```bash
curl -H "Authorization: Bearer $METRICS_TOKEN" https://TU-HOST/api/metrics
```

Las métricas incluyen uptime, memoria, límites/estadísticas del limitador, caché de respuestas y gates de proveedores de **esa instancia**. Para totales distribuidos hay que agregar instancias o consultar el almacén compartido.

Alertas sugeridas: `/health` distinto de 200 en dos sondas; versión o `revision` distinta de `package.json`/`EXPECTED_COMMIT` tras desplegar; `distributed != true` cuando se espera Redis; `storeErrors` creciente; picos de 429; y `metrics.unauthorized` repetido.

## Auditoría y privacidad

Eventos JSON en la salida del proceso: `rate_limit.denied`, `rate_limit.store_error`, `metrics.unauthorized`, `api.request_timeout` y `api.unhandled_error`. Cada petición admite un `X-Request-Id` bien formado o genera uno y lo devuelve en la respuesta.

No se registran IPs en claro, tokens, queries ni URLs completas. La IP se guarda como hash truncado; define `AUDIT_IP_SALT` para impedir que se recalcule fuera. `AUDIT_LOG=off` silencia la emisión. Retención y reenvío dependen del colector de la plataforma.

## Verificación operativa

```bash
node scripts/http-smoke.js
npm run cf:build
node scripts/deploy-check.js --offline
EXPECTED_COMMIT="$(git rev-parse HEAD)" node scripts/live-version.js https://TU-HOST
EXPECTED_COMMIT="$(git rev-parse HEAD)" node scripts/deploy-check.js --strict https://TU-HOST
```

El smoke no usa Internet: simula el transporte saliente y comprueba HTTP real, filtro strict, releases duales, rechazo de inglés/unknown, caché/cabeceras, parámetros hostiles y rutas retiradas. Para producción siguen pendientes las pruebas de carga con el Redis y los proxies reales.
