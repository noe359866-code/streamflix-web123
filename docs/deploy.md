# Despliegue en servidores gratuitos

La app es un servidor Node.js sin build: sirve `public/` y ejecuta la API del
addon (`addon/http.js`). Cualquier host que (1) ejecute Node y (2) inyecte un
puerto por `PORT` puede alojarla. La única dependencia de producción es
`undici` (fetch con deny-list de DNS) más `ipaddr.js`; no hay base de datos ni
escrituras en disco.

**Host de referencia: Beamup** (`*.baby-beamup.club`), el servicio gratuito que
Stremio recomienda para addons en el SDK. Es el único de la lista pensado para
esto: proceso Node persistente con memoria en memoria, sin cold start de
funciones y con su propio caché en el borde. El resto de configuraciones
(Render, Railway, Koyeb, Fly, Netlify, Vercel, Dokku) siguen en el repositorio
como alternativas.

## Requisitos del proyecto

| Pieza | Valor |
| --- | --- |
| Node.js | `engines: ">=18.17.0"`; probado en 18.20, 20.20 y 22.22 (matriz de CI) |
| Instalación | `npm ci --omit=dev --ignore-scripts --no-audit --no-fund` |
| Arranque | `npm start` → `node server.js` |
| Puerto | `PORT` (defecto 3000) escuchando en `0.0.0.0` |
| Health check | `GET /health` (exento del limitador) |
| CI de despliegue | Node 20+ en el runner (`fetch` global); la app sigue en Node 18.17+ |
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
| **Beamup** (principal) | `beamup.json`, `Procfile`, `package.json` | CLI `beamup-cli`: `beamup deploy` (buildpack de Node, sin `Dockerfile` en la raíz) |
| **Beamup desde GitHub** | `.github/workflows/beamup-deploy.yml`, `scripts/beamup-deploy.js` | Un token en `BEAMUP_GH_TOKEN`; el Action crea la clave SSH, despliega y la revoca |
| Vercel | `vercel.json` + `api/index.js` | Importar el repo; estático en el CDN y API en una función `maxDuration: 60` |
| Render | `render.yaml` | Dashboard → New → Blueprint → este repo (plan free) |
| Railway | `railway.json`, `Procfile` | New Project → Deploy from GitHub; Nixpacks usa el JSON |
| Koyeb | `koyeb.yaml` | `koyeb deploy .` o crear Web Service con buildpack y puerto 8000 |
| Fly.io | `deploy/fly/Dockerfile`, `deploy/fly/fly.toml` | `fly deploy . --config deploy/fly/fly.toml` |
| Netlify | `netlify.toml`, `netlify/functions/api.js` | Conectar el repo; publica `public/` y la función `api` |
| Heroku-like (Dokku/Coolify…) | `app.json`, `Procfile` | Buildpack (sin `Dockerfile` en la raíz; el de Fly está en `deploy/fly/`) |

## Particularidades por host

## Beamup (baby-beamup.club)

Beamup es Dokku + buildpacks con un nginx delante y réplicas en un swarm. No
hay panel para elegir runtime: lo deduce del repositorio, y por eso hay tres
detalles que importan.

### 1. Buildpack, no imagen

En Dokku los detectores se evalúan en orden y el primero que responde gana:
`builder-herokuish` (si hay `.buildpacks`, `BUILDPACK_URL` en el entorno o
`.env`) y **después** `builder-dockerfile` (`builder-dockerfile/builder-detect`,
que sólo mira si existe `Dockerfile` en la raíz). Para un repo Node normal el
primero no aplica y el resultado es Herokuish; el `Dockerfile` se elige sólo
cuando existe en la **raíz**. Beamup sólo sincroniza apps
construidas con Herokuish (las de imagen necesitan que el nombre incluya
`docker`). Por eso:

- La raíz **no** tiene `Dockerfile`; el de Fly/Koyeb vive en `deploy/fly/` y se
  construye con la raíz como contexto (`docker build -f deploy/fly/Dockerfile .`).
- El buildpack de Node lee `package.json` (`engines.node`), instala con el
  lockfile e ignora `devDependencies`; después arranca `Procfile`
  (`web: node server.js`).
- El proceso recibe `PORT` inyectado y escucha en `0.0.0.0` (`HOST`).

### 2. nginx cachea 200/302 durante 2 h ignorando `Cache-Control`

El nginx de Beamup declara `proxy_cache_valid 200 302 2h` **sin** respetar las
cabeceras del origen. Consecuencias sobre lo que ya hace la app:

- `/manifest.json`, `/:token/manifest.json`, catálogos y `/stream/...` se
  cachean 2 h en el borde aunque la app diga `no-store`. Una instancia fría
  que responda `503` al linter **no** se cachea (`proxy_cache` sólo guarda
  200/302), así que el linter de Beamup sí puede recuperarse.
- Un manifiesto servido tras fallar la consulta al manifiesto externo de Nuvio (`no-store`) podría quedar congelado 2 h.
  `node scripts/beamup-check.js https://TU-URL` lo detecta antes de publicar.
- Con debrid configurado, las respuestas de `stream` llevan `no-store` porque
  contienen URLs firmadas: en Beamup el borde las guardaría 2 h para **esa
  URL concreta**. Stremio pide la misma URL al reintentar, así que en la
  práctica es una caché por usuario y no se mezcla entre cuentas; aun así,
  si usas debrid con datos sensibles, valora usar un host sin caché
  compartida de por medio.
- El contador de entrada vive en memoria del proceso: la app corre en **una**
  réplica, así que el límite es consistente, pero los rechazos de nginx no
  cuentan y el límite se reinicia en cada despliegue.

### 3. IP del cliente

nginx reenvía `X-Forwarded-For` con la IP real y `proxy_set_header Host`
(por defecto) con el dominio público, así que el logo del manifiesto sale con
el dominio correcto. El limitador usa la IP del socket salvo que configures
`TRUSTED_PROXY_CIDRS`; en Beamup el socket es el del proxy. Dos opciones:

- **Recomendado si el límite por IP importa**: averigua el rango del proxy y
  decláralo, por ejemplo `TRUSTED_PROXY_CIDRS=10.0.0.0/8,172.16.0.0/12`. Es un
  rango privado de la red de Dokku/swarm. Con eso el limitador toma el último
  salto de `X-Forwarded-For` que no sea del proxy, es decir, el cliente.
- **Sin configurar**: todas las peticiones cuentan con la IP del proxy y el
  límite se comporta casi como un límite global del proceso. Para un addon
  público es aceptable al principio, pero bloquea a todos a la vez si alguien
  abusa.

`CLIENT_IP_HEADER` no aplica (no hay una cabecera propia como
`fly-client-ip`). La auditoría sigue sin guardar IPs en claro.

### Desplegar desde GitHub (sin terminal)

`.github/workflows/beamup-deploy.yml` hace el despliegue completo con **un solo
secreto**. La clave está en que Beamup autoriza por SSH leyendo
`https://github.com/<usuario>.keys`, así que el runner genera una clave
efímera, la registra en tu cuenta, empuja y la borra al terminar:

```
workflow_dispatch (o push a main) → checkout
  → scripts/beamup-deploy.js register    (ssh-keygen + POST /user/keys)
  → scripts/beamup-sync-keys.js          (ssh + clave de control → sync-github-keys)
  → git push --force beamup HEAD:master  (buildpack + linter de Beamup)
  → scripts/beamup-check.js --strict <URL>
  → scripts/beamup-deploy.js revoke      (siempre: DELETE /user/keys/<id>)
```

Registrar la clave en GitHub **no basta**: Beamup no consulta
`github.com/<usuario>.keys` en cada conexión, sólo acepta las claves que ya
están en su `authorized_keys`, y éstas se escriben cuando alguien ejecuta
`ssh dokku@<host> sync-github-keys <usuario>`. Ese comando lo permite
únicamente la **clave de control** que publica `beamup-cli`; por eso el CLI
hace las dos cosas juntas. Sin el paso intermedio el push falla con
`dokku@a.baby-beamup.club: Permission denied (publickey)`.

**Configurarlo (una vez):** crea el token en GitHub —**fine-grained** con
*Resource owner* = tu usuario, *Repository access* = **Public repositories** y
permiso de cuenta **Git SSH keys → Read and write**, o **clásico** con el scope
`admin:public_key`— y pégalo en Settings → Secrets and variables → Actions →
New repository secret, nombre `BEAMUP_GH_TOKEN` (no en un archivo del repo).
Después: pestaña **Actions → Desplegar en Beamup → Run workflow**. No hace falta ninguna clave SSH a mano ni instalar nada. El run
publica en el resumen la URL del addon y su `/configure`.

Guía dedicada, con resolución de problemas y seguridad:
[beamup-actions.md](beamup-actions.md).

Variables opcionales (Settings → Variables):

| Variable | Para qué |
| --- | --- |
| `BEAMUP_URL` | URL pública ya conocida (si no, se calcula con el hash del usuario) |
| `BEAMUP_GITHUB_USER` | Cuenta cuyo espacio de nombres usa Beamup (defecto: dueño del token) |
| `BEAMUP_PROJECT` | Nombre del proyecto (defecto: `beamup.json` → `projectName`) |
| `BEAMUP_PUBLIC_HOST` | Host de Beamup (defecto `a.baby-beamup.club`) |

Detalles que conviene saber:

- El token **sólo** puede gestionar claves SSH: clásico con `admin:public_key`,
  o fine-grained con **Git SSH keys** en lectura y escritura.
  No se guarda en el repo y el workflow nunca lo interpola en un `run:`:
  llegaría a los logs. Si el token no tiene ese permiso, el paso falla con
  `403` y un mensaje que lo explica.
- `scripts/beamup-deploy.js` necesita Node 20+ (usa `fetch` global); el
  `server.js` de la app sigue funcionando desde Node 18.17.
- El despliegue automático en `main` ignora cambios de documentación,
  `test/` y `public/audio/`: el nginx de Beamup cachea 2 h, así que no tiene
  sentido gastar un despliegue por un `.md`.
- `git push --force beamup HEAD:master` es lo que hace también `beamup-cli`:
  Beamup publica siempre `master` y el runner hace checkout desacoplado.
- Si un job se cancela entre `register` y `revoke`, queda una clave pública
  `beamup-ci …` inerte en tu cuenta: bórrala en Settings → SSH and GPG keys.
  La privada vivió sólo en ese runner.
- El primer `push` crea la app. Un repo **no** se puede desplegar dos veces:
  antes de cambiar de nombre, `beamup delete`.

### Desplegar con el CLI (local)

```bash
npm install -g beamup-cli        # o: npx beamup-cli
beamup config                    # host: a.baby-beamup.club  + tu usuario de GitHub
                                 # (añade tu clave SSH a GitHub antes)
node scripts/beamup-check.js     # comprobación local: buildpack, Procfile, PORT
beamup deploy                    # primer despliegue y cada actualización
beamup logs                      # logs del proceso
beamup secrets NOMBRE valor       # configura secretos opcionales de la app
```

- `beamup.json` ya fija `projectName: "torrent-pro"`. La URL resultante es
  `https://<hash-de-tu-usuario>-torrent-pro.baby-beamup.club`; el hash lo
  calcula el CLI con tu usuario de GitHub (SHA-256 de `usuario\n`, 12
  caracteres). No lo copies de otra cuenta.
- Un mismo repositorio **no** se puede desplegar dos veces: para renombrar,
  `beamup delete` y volver a empezar con `beamup.json` limpio.
- El dominio es el que queda en el manifiesto (el CLI no pregunta por uno
  propio). Después del primer despliegue, comprueba la URL real con
  `node scripts/beamup-check.js https://TU-URL` y úsala en `/configure`.
- Al terminar cada push, Beamup llama a `/manifest.json` varias veces y lo
  valida con `stremio-addon-linter`; si no es válido, rechaza el despliegue.
  El mismo linter corre en local con `node scripts/beamup-check.js`.
- Recursos por app: 1,2 CPU y 1 GB de memoria (límite del swarm), 20 apps por
  cuenta. Sin límite de horas, sin suspensión por inactividad.
- Beamup cachea también los estáticos; los cambios de `public/` pueden tardar
  hasta 2 h en verse en el borde. Su nginx cachea `200/302` 2 h ignorando
  `Cache-Control`: afecta a un manifiesto degradado y a las URLs debrid firmadas
  de un mismo token (su caducidad la fija el proveedor debrid).
- Antes de crear la clave SSH efímera y empujar, `beamup-deploy.yml` ejecuta
  `npm test` y `node scripts/http-smoke.js` (hermético, sin red real): un push
  con pruebas en rojo no llega a Beamup aunque `test.yml` sea otro workflow.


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

- Despliegue desde la raíz con `fly deploy . --config deploy/fly/fly.toml`: el
  `dockerfile` del `fly.toml` se resuelve relativo a ese archivo, pero el
  contexto de build es la raíz (el `Dockerfile` copia `package.json` y `public/`).
- La imagen también sirve para un VPS, Coolify o Koyeb en modo Docker:
  `docker build -f deploy/fly/Dockerfile -t streamflix .`
- `fly.toml` publica el 8080 interno y fija `PORT=8080`.
- Fly **añade** la IP del cliente en `fly-client-ip`: como el contenedor no es
  alcanzable directamente, `fly.toml` activa `CLIENT_IP_HEADER=fly-client-ip`
  para que el limitador distinga clientes. Solo úsalo si no hay otro proxy
  delante que pueda falsificar la cabecera.

### Netlify (free)

- Funciones en AWS Lambda: Node 20/22 se elige en Site settings → Environment → Functions.
- **10 s por invocación** en el plan free (hasta 26 s configurable en planes
  superiores). Con `NETLIFY=true` y sin `REQUEST_BUDGET_MS`, el presupuesto por
  defecto baja a **9000 ms** para responder 504/503 limpio antes del corte; en un
  plan de 26 s fija `REQUEST_BUDGET_MS=24000`.
- `/api/kofi/*`, `/api/*`, `/health`, `/manifest.json`, `/:token/manifest.json`,
  `/stream/*`, `/catalog/*` y `/:token/{stream,catalog}/*` conservan su ruta en
  `__path` hacia `netlify/functions/api.js`, que reutiliza `api/index.js` (mismo
  contrato que Vercel) pasando `event.body` (UTF-8 o Base64), método en
  mayúsculas, `HEAD` sin cuerpo e IP de `x-nf-client-connection-ip` al limitador.
- Las cabeceras de caché en `netlify.toml` se declaran por ruta literal: Netlify
  no expande grupos regex en `[[headers]].for`.
- 125K invocaciones/mes; el CDN sirve `public/` sin gastar invocaciones.

### Vercel

- Ver `README.md`. `s-maxage` se apoya en el CDN; `maxDuration: 60`.
- Los rewrites de `/catalog/...` pasan la ruta de extras completa en `__path`
  (cualquier `clave=valor&...`, no solo `genre`/`skip`), y `X-Frame-Options: DENY`
  concuerda con `frame-ancestors 'none'`.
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
| `REQUEST_BUDGET_MS` | Tope de tiempo por petición (1000–120000, defecto 24000; 9000 automático con `NETLIFY=true` salvo que se fije) |
| `PUBLIC_ORIGIN` | Origen público fijo (`https://addon.example`) detrás de proxies que no reenvían el host público; se valida que sea host público |
| `EUROPEANA_API_KEY` | Habilita Europeana en películas (solo CC0 / dominio público / CC BY / CC BY-SA) |
| `TORZNAB_URL`, `TORZNAB_API_KEY` | Indexador Torznab del servidor (permite URL privada del administrador) |
| `YGG_BASE_URL` | Espejo HTTPS de Yggtorrent (defecto `https://www.yggtorrent.rest`, respaldo `.my`) |
| `RUTRACKER_RU_REQUIRE_HTTPS` | Defecto `1` (solo HTTPS estricto); `0` permite probar HTTP solo si el puerto 443 no habla TLS |
| `DMHY_BASE_URL` | Origen HTTPS de DMHY (defecto `https://share.dmhy.org`) |
| `TORRENTSOME_BASE_URL` | Dominio HTTPS vigente de Torrentsome (defecto `https://torrentsome276.com`; rota el número) |
| `BT52_BASE_URL` / `BT52_BASE_URLS` | Uno o hasta tres espejos HTTPS de 52BT separados por comas (defecto `https://7e1o9rbz.529075.xyz` y `https://is290ll2.529075.xyz`; el subdominio rota semanalmente) |
| `CLIENT_IP_HEADER` | Cabecera de IP real del proxy de la plataforma (`fly-client-ip`) |
| `TRUSTED_PROXY_CIDRS` | Redes de proxies propios cuyo `X-Forwarded-For` se acepta (el rango interno del proxy de Beamup, si lo conoces) |
| `KOFI_VERIFICATION_TOKEN`, `KOFI_GOAL_ENABLED=1` | Progreso de donaciones |
| `METRICS_TOKEN` | Habilita `/api/metrics` |
| `AUDIT_IP_SALT`, `AUDIT_LOG=off` | Auditoría |

Variables del despliegue (no las usa la app, las lee el workflow y los
scripts de despliegue): `BEAMUP_GH_TOKEN` (secreto), `BEAMUP_URL`,
`BEAMUP_GITHUB_USER`, `BEAMUP_PROJECT`, `BEAMUP_PUBLIC_HOST`. Ver la sección
de Beamup.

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
node scripts/beamup-check.js     # buildpack + Procfile + PORT para Beamup
PORT=8080 npm start &            # arranque como en el host
curl -fsS http://127.0.0.1:8080/health
```

`node scripts/beamup-check.js` sin argumentos calcula la URL a partir de
`BEAMUP_GITHUB_USER` (o del usuario de `gh`) y comprueba además el manifiesto
en vivo, si el nginx de Beamup puede cachearlo y el linter que usa Beamup al
desplegar. Antes del primer despliegue sólo avisa de que la app aún no existe;
con `--strict` (lo que usa el workflow después del push) eso cuenta como fallo.

El mismo script corre dentro de `.github/workflows/beamup-deploy.yml`, así que
lo que valida el Action es exactamente lo que puedes reproducir en local.

`GET /api/status` devuelve `startedAtMs`, `uptimeSeconds`, `commit` y
`vercel`; úsalo para saber si la instancia terminó de arrancar tras un
cold start.

## Limitaciones comunes a todos los planes free

- **Cold start**: Render ~50 s, Koyeb y Fly unos segundos. Beamup no tiene
  cold start: el proceso queda levantado entre peticiones. Un cliente Stremio
  puede reintentar; el health check evita enrutar tráfico antes de tiempo.
- **Una instancia**: la caché en memoria no se comparte. Con varias
  instancias hace falta Redis para el límite y no hay caché distribuida.
- **Cuotas**: Render 750 h/mes, Vercel y Netlify cuotas de invocaciones,
  Fly/Koyeb suspensión por inactividad, Beamup 20 apps y 1 GB por app sin
  cuota de peticiones. Ninguno garantiza disponibilidad;
  para producción real conviene un plan de pago o un VPS.
- **Tráfico volumétrico**: ningún limitador dentro de la función sustituye al
  WAF/límites del borde de la plataforma.
