# Despliegue en servidores gratuitos

La app es un servidor Node.js sin build: sirve `public/` y ejecuta la API del
addon (`addon/http.js`). Cualquier host que (1) ejecute Node y (2) inyecte un
puerto por `PORT` puede alojarla. La única dependencia de producción es
`undici` (fetch con deny-list de DNS) más `ipaddr.js`; no hay base de datos ni
escrituras en disco.

## Requisitos del proyecto

| Pieza | Valor |
| --- | --- |
| Node.js | `engines: ">=18.17.0"`; probado en 18.20, 20.20 y 22.22 (matriz de CI) |
| Instalación | `npm ci --omit=dev --ignore-scripts --no-audit --no-fund` |
| Arranque | `npm start` → `node server.js` |
| Puerto | `PORT` (defecto 3000) escuchando en `0.0.0.0` |
| Health check | `GET /health` (exento del limitador) |
| Disco | Solo lectura de `public/`; no se escribe nada |

`undici` está fijado a la versión `6.x` porque su rango de motores es
`>=18.17`: la `7.x` exige Node 20.18+ y **no importa en Node 18**. El fetch
nativo de Node 18/20 no aplica el `dispatcher` con el `lookup` de DNS
validado, así que el servidor usa `runtimeFetch` de `addon/compat.js` (el
fetch de undici) en todos sus puntos de entrada. `addon/compat.js` también
rellena `File` y `AbortSignal.any` cuando el runtime no los trae.

## Configuraciones incluidas

| Host | Archivo | Cómo se despliega |
| --- | --- | --- |
| Vercel | `vercel.json` + `api/index.js` | Importar el repo; estático en el CDN y API en una función `maxDuration: 60` |
| Render | `render.yaml` | Dashboard → New → Blueprint → este repo (plan free) |
| Railway | `railway.json`, `Procfile` | New Project → Deploy from GitHub; Nixpacks usa el JSON |
| Koyeb | `koyeb.yaml` | `koyeb deploy .` o crear Web Service con buildpack y puerto 8000 |
| Fly.io | `Dockerfile`, `fly.toml` | `fly launch --copy-config` y `fly deploy` |
| Netlify | `netlify.toml`, `netlify/functions/api.js` | Conectar el repo; publica `public/` y la función `api` |
| Heroku-like (Dokku/Coolify…) | `app.json`, `Procfile`, `Dockerfile` | Buildpack o imagen |

## Particularidades por host

### Render (free)

- Duerme a los 15 min sin tráfico; el primer acceso espera ~50 s.
- Una instancia, sin escalado: el limitador en memoria basta. Con
  `UPSTASH_REDIS_*` pasa a ser compartido.
- `PORT` lo inyecta Render (10000 por defecto); no lo fijes a mano.
- La versión de Node sale de `.nvmrc` (22) o de `NODE_VERSION`.

### Railway

- Sin límite de horas, pero el crédito free se agota. `PORT` se inyecta.
- Con varias réplicas, configura `UPSTASH_REDIS_*` para que el límite sea
  global; si no, cada réplica limita por separado.

### Koyeb (free)

- Se escala a cero tras 1 h sin tráfico; una instancia free por organización.
- `PORT=8000` y la ruta pública `/` al puerto 8000; health check `/health`.
- Koyeb lee la versión de Node de `engines`.

### Fly.io

- `fly.toml` publica el 8080 interno y fija `PORT=8080`.
- Fly **añade** la IP del cliente en `fly-client-ip`: como el contenedor no es
  alcanzable directamente, `fly.toml` activa `CLIENT_IP_HEADER=fly-client-ip`
  para que el limitador distinga clientes. Solo úsalo si no hay otro proxy
  delante que pueda falsificar la cabecera.

### Netlify (free)

- Funciones en AWS Lambda: Node 20/22 se elige en Site settings → Environment.
- **10 s por invocación** en el plan free (hasta 26 s configurable). El addon
  acota cada paso con `REQUEST_BUDGET_MS` y responde 503 en vez de que la
  plataforma corte la conexión; para Netlify conviene `REQUEST_BUDGET_MS=9000`.
- `/api/*` y las rutas del addon van a `netlify/functions/api.js`, que
  reutiliza `api/index.js` (mismo contrato que Vercel).
- 125K invocaciones/mes; el CDN sirve `public/` sin gastar invocaciones.

### Vercel

- Ver `README.md`. `s-maxage` se apoya en el CDN; `maxDuration: 60`.
- Las guías de uso justo de Vercel clasifican los scrapers como uso no
  permitido: confirma la política antes de alojar el backend ahí.

## Variables de entorno

Todas son opcionales; sin ninguna, la app funciona con caché y limitador en
memoria.

| Variable | Efecto |
| --- | --- |
| `PORT`, `HOST` | Puerto e interfaz de escucha (`HOST` defecto `0.0.0.0`) |
| `NODE_ENV=production` | Desactiva el modo vista previa embebible |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` (o `KV_REST_API_*`) | Limitador distribuido |
| `RATE_LIMIT_*` | Límites por categoría y margen de consulta a Redis |
| `REQUEST_BUDGET_MS` | Tope de tiempo por petición (1000–120000, defecto 24000). Bájalo en hosts con funciones de 10 s |
| `CLIENT_IP_HEADER` | Cabecera de IP real del proxy de la plataforma (`fly-client-ip`) |
| `TRUSTED_PROXY_CIDRS` | Redes de proxies propios cuyo `X-Forwarded-For` se acepta |
| `TMDB_API_KEY` / `TMDB_READ_ACCESS_TOKEN` | Catálogos de plataformas |
| `KOFI_VERIFICATION_TOKEN`, `KOFI_GOAL_ENABLED=1` | Progreso de donaciones |
| `METRICS_TOKEN` | Habilita `/api/metrics` |
| `AUDIT_IP_SALT`, `AUDIT_LOG=off` | Auditoría |

Detalle del limitador y del coste en Redis en
[docs/operations.md](operations.md); la meta de Ko-fi en
[docs/kofi-goal.md](kofi-goal.md).

## Tráfico y coste

Cada búsqueda de Stremio cuesta ~170 KB de descarga de fuentes y ~50 ms de CPU
(medido con los fixtures). Qué implica para las cuotas gratuitas y cuántos
meses alcanzan 50 USD: [docs/costes.md](costes.md).

## Comprobaciones antes de publicar

```bash
npm ci --ignore-scripts          # o --omit=dev para producción
npm test                         # suite completa
node scripts/http-smoke.js       # rutas HTTP reales contra el servidor
PORT=8080 npm start &            # arranque como en el host
curl -fsS http://127.0.0.1:8080/health
```

`GET /api/status` devuelve `startedAtMs`, `uptimeSeconds`, `commit` y
`vercel`; úsalo para saber si la instancia terminó de arrancar tras un
cold start.

## Limitaciones comunes a todos los planes free

- **Cold start**: Render ~50 s, Koyeb y Fly unos segundos. Un cliente Stremio
  puede reintentar; el health check evita enrutar tráfico antes de tiempo.
- **Una instancia**: la caché en memoria no se comparte. Con varias
  instancias hace falta Redis para el límite y no hay caché distribuida.
- **Cuotas**: Render 750 h/mes, Vercel y Netlify cuotas de invocaciones,
  Fly/Koyeb suspensión por inactividad. Ninguno garantiza disponibilidad;
  para producción real conviene un plan de pago o un VPS.
- **Tráfico volumétrico**: ningún limitador dentro de la función sustituye al
  WAF/límites del borde de la plataforma.
