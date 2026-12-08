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
| `stream` | `.../stream/movie|series/...` | 30/min | `RATE_LIMIT_STREAM_PER_MIN` |
| `catalog` | `.../catalog/...`, `manifest.json`, `/api/platforms`, `/api/cinemeta/` | 120/min | `RATE_LIMIT_CATALOG_PER_MIN` |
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
- En Vercel, los estáticos los sirve el CDN y las respuestas de catálogo y
  stream se cachean en el borde (`s-maxage`): el limitador de la función
  solo ve las peticiones que no reutilizan la caché.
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
   `KV_REST_API_URL` / `KV_REST_API_TOKEN` de Vercel KV), todas las
   instancias comparten los contadores en ese Redis. Cada comprobación es
   una sola petición pipeline (`INCR` de la ventana actual, `GET` de la
   anterior, `PEXPIRE`), con timeout de 750 ms por defecto
   (`RATE_LIMIT_STORE_TIMEOUT_MS`, 50–5000).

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
true|false }`. Las pruebas automáticas usan un almacén compartido falso y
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
  (permitidas/rechazadas por categoría, errores del almacén y usos del
  fallback local). Sin `METRICS_TOKEN` configurada, la ruta responde 404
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
{"ts":"2026-12-08T06:42:54.317Z","level":"audit","service":"streamflix-web","event":"rate_limit.denied","ipHash":"fd3fb1148faacb1d","requestId":"…","category":"static","status":429,"limit":1,"remaining":0,"retryAfterMs":35683,"rateLimitMode":"memory","method":"GET"}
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

## Variables de entorno nuevas

| Variable | Efecto |
| --- | --- |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` (o `KV_REST_API_URL` / `KV_REST_API_TOKEN`) | Activa el limitador distribuido en Redis |
| `RATE_LIMIT_STORE_TIMEOUT_MS` | Timeout de cada comprobación distribuida (50–5000, defecto 750) |
| `RATE_LIMIT_GLOBAL_PER_MIN`, `RATE_LIMIT_STREAM_PER_MIN`, `RATE_LIMIT_CATALOG_PER_MIN`, `RATE_LIMIT_METRICS_PER_MIN`, `RATE_LIMIT_STATIC_PER_MIN`, `RATE_LIMIT_DEFAULT_PER_MIN` | Límites por categoría (enteros 1–100000; fuera de rango se ignora la variable) |
| `RATE_LIMIT_DISABLED=1` | Desactiva el limitador (emergencia) |
| `METRICS_TOKEN` | Habilita `/api/metrics` y fija el Bearer exigido |
| `AUDIT_IP_SALT` | Sal del hash de IPs en auditoría |
| `AUDIT_LOG=off` | Silencia los eventos de auditoría |

Siguen pendientes, y este cambio no los resuelve: configurar el Redis real
en producción y medir con carga multiinstancia en staging, agregar las
métricas entre instancias si se necesitan totales globales, y la primera
línea de defensa en el borde (WAF/límites del proveedor) contra tráfico
volumétrico, que ningún limitador por IP en la función puede absorber.
