# Despliegue en Beamup

Beamup ejecuta `server.js` con el buildpack de Node. El mismo proceso sirve
`public/` y las rutas de `addon/http.js`. Las únicas dependencias de producción
son `undici` e `ipaddr.js`.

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
| **Beamup** (principal) | `beamup.json`, `app.json`, `Procfile`, `package.json` | CLI `beamup-cli`: `beamup deploy` (buildpack de Node, sin `Dockerfile` en la raíz) |
| **Beamup desde GitHub** | `.github/workflows/beamup-deploy.yml`, `scripts/beamup-deploy.js` | Un token en `BEAMUP_GH_TOKEN`; el Action crea la clave SSH, despliega y la revoca |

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

- La raíz **no** tiene `Dockerfile`.
- El buildpack de Node lee `package.json` (`engines.node`), instala con el
  lockfile e ignora `devDependencies`; después arranca `Procfile`
  (`web: node server.js`).
- El generador Swarm de Beamup asigna `command: /start web` a las imágenes
  Herokuish. Herokuish resuelve ese comando leyendo `Procfile` y ejecuta
  `web: node server.js`; esto confirma el contrato del template, no un arranque
  en el servidor vivo.
- El proceso recibe `PORT` inyectado y escucha en `0.0.0.0` (`HOST`).

### 2. nginx: 2 h como valor por defecto, no como regla absoluta

La plantilla pública de Beamup declara `proxy_cache_valid 200 302 2h` y **no
incluye `proxy_ignore_headers`** en ese bloque. Según la documentación de
nginx, las cabeceras de respuesta tienen prioridad sobre ese valor:
`X-Accel-Expires`, `Expires` y `Cache-Control` pueden ajustar o desactivar el
caché; `Set-Cookie` y `Vary: *` también lo impiden por defecto. No se ha
consultado la configuración efectiva (`nginx -T`) de la instancia en vivo. Las
consecuencias sobre la app, si el servidor usa esa plantilla, son:

- `/manifest.json`, `/:token/manifest.json`, catálogos y `/stream/...` pueden
  cachearse cuando sus cabeceras lo permiten. Las respuestas de la app con
  `no-store` llevan `X-Accel-Expires: 0`, por lo que no se guardan por defecto;
  los `503` no entran en la regla `200/302`. `proxy_cache_use_stale` puede
  servir una respuesta anteriormente cacheada durante un fallo del origen, pero
  no convierte una respuesta degradada nueva en una entrada de 2 h.
- Si falla la consulta al manifiesto externo de Nuvio, la app devuelve `no-store`
  y `X-Accel-Expires: 0`. `node scripts/beamup-check.js https://TU-URL` permite
  detectar esa respuesta incompleta antes de publicar. Una compactación por
  tamaño también usa `no-store`, pero se identifica con
  `X-Magnetar-Manifest-Compacted: 1` y no debe confundirse con esa caída.
- Con debrid configurado, las respuestas de `stream` llevan `no-store` porque
  contienen URLs firmadas y también `X-Accel-Expires: 0`; el borde no debe
  cachearlas por defecto. La caché en memoria tampoco guarda esas respuestas.
- Los estáticos tienen sus propias cabeceras (`max-age=300` para assets y
  `no-cache` para HTML), así que no heredan automáticamente los 2 h del valor
  por defecto.
- El contador de entrada vive en memoria del proceso: la app corre en **una**
  réplica, así que el límite es consistente, pero los rechazos de nginx no
  cuentan y el límite se reinicia en cada despliegue.

### 3. IP del cliente y despliegues sin corte

El template de Beamup no define explícitamente `proxy_set_header Host` ni
`X-Forwarded-For`: nginx puede enviar el nombre del upstream y el proxy puede
aportar `X-Forwarded-For`. La app reconstruye los hosts cortos de
Beamup y descarta puertos internos como `:80` o `:5000` cuando corresponden al
dominio público, para que el logo del manifiesto use una URL válida.

- **Detección automática en Beamup (`*.baby-beamup.club`):** si no defines
  `TRUSTED_PROXY_CIDRS`, el socket entrante pertenece a la red privada de
  Docker Swarm/Dokku (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`,
  loopback o `fc00::/7`) y hay una cadena `X-Forwarded-For` válida,
  `inboundClientAddress` recorre esa cadena y aísla el límite por la IP real de
  cada usuario sin necesidad de `beamup secrets`. Si falta `X-Forwarded-For`,
  usa la IP del socket (la del proxy) y el límite puede ser global.
- **Personalización explícita:** si despliegas tras otro proxy inverso (o
  quieres fijar un rango concreto), define `TRUSTED_PROXY_CIDRS` (por ejemplo
  `10.0.0.0/8,172.16.0.0/12`; `TRUSTED_PROXY_CIDRS=""` desactiva por completo
  la lectura de `X-Forwarded-For`).
- **Host privado:** en desarrollo puede conservarse el Host local para las
  pruebas. En producción, si ni `Host` ni `X-Forwarded-Host` aportan un nombre
  público utilizable, el fallback es `localhost`, no una IP privada; define
  `PUBLIC_ORIGIN` con el origen público si el proxy no expone ese dominio. El
  preflight rechaza un logo privado o incompleto en un despliegue remoto.
- **Keep-alive y `CHECKS`:** `server.js` fija `keepAliveTimeout = 65 s` y
  `headersTimeout = 66 s`. Con el `keepalive_timeout` por defecto documentado de
  60 s de nginx upstream, el proceso cierra después del proxy; el `keepalive 300`
  del template es el número de conexiones, no el tiempo de espera. El template
  no fija otro `keepalive_timeout`, así que la versión instalada debe comprobarse
  si se investigan `502`. La app también precalienta Nuvio y declara en
  `app.json` → `healthchecks.web` un check de arranque sobre `/health`
  (contenido `"ok":true`, 12 intentos, ventana ≈ 156 s) para que Dokku valide el
  contenedor nuevo antes de conmutar tráfico. El archivo `CHECKS` se conserva,
  pero Dokku ≥ 0.31 (Beamup usa 0.34) ya no lo lee.
- **Cabeceras de borde (`X-Accel-Expires`):** `sendJsonPayload` traduce
  `Cache-Control` a `X-Accel-Expires` (`0` cuando lleva `no-store` y el TTL de
  `s-maxage`/`max-age` cuando es cacheable); `/health` y `/api/status` lo
  declaran explícitamente. Las respuestas directas con `res.writeHead` no
  heredan esa conversión: con la plantilla sin `proxy_ignore_headers`, nginx
  también procesa `Cache-Control`, pero no debe afirmarse que todas las
  respuestas llevan `X-Accel-Expires`.

`CLIENT_IP_HEADER` sólo se activa explícitamente. Si un proxy expone el origen
en otra cabecera (por ejemplo `CF-Connecting-IP`), hay que configurar su
nombre. La auditoría sigue sin guardar IPs en claro.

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
  → health + manifiesto canónico (comprobación estricta repetida hasta 5 min)
  → scripts/beamup-deploy.js revoke      (siempre: DELETE /user/keys/<id>)
```

Un push aceptado no significa que el addon ya sea el nuevo. Beamup construye la
imagen y después sincroniza el registro y el swarm; si ese último paso falla, el
push termina con `pre-receive hook declined` **después** de pasar el linter y la
instancia anterior sigue en línea: el addon responde, el manifiesto es válido y
la versión no cambia. Por eso el workflow compara `/health` (que va con
`no-store`) y `/manifest.json` con la versión del repositorio; `beamup-check.js
--strict` falla si cualquiera de los dos no coincide y el deploy reintenta la
comprobación completa mientras el borde puede conservar una copia anterior. Si
el rechazo llega después del build, no se repite el intento
(cada uno son otros ~4 minutos de build para el mismo resultado): se corta, se
explica el motivo y la salida del push queda como artefacto del run.

`.github/workflows/beamup-retry.yml` completa el circuito: el despliegue lo
lanza con `gh workflow run` en su paso `if: failure()` (y además corre cada 30
minutos como red de seguridad);
lee `/health` y, si la instancia está atrasada respecto a `main`, relanza el
despliegue. No lanza nada si ya hay uno en curso, si no pudo leer el estado o si
ya hubo 4 intentos en la última hora. Se desactiva con `BEAMUP_AUTO_RETRY=0`.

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
  `test/` y `public/audio/` para evitar despliegues que no cambian el addon;
  el caché del borde sigue dependiendo de las cabeceras de cada respuesta.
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

- `beamup.json` ya fija `projectName: "magnetar"`. La URL resultante es
  `https://<hash-de-tu-usuario>-magnetar.baby-beamup.club`; el hash lo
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
- Beamup también puede cachear estáticos, pero sus cabeceras mandan: los assets
  declaran `max-age=300` y el HTML `no-cache`. Un manifiesto degradado con
  `no-store` y las URLs debrid firmadas con `X-Accel-Expires: 0` no deben
  cachearse por defecto; la caducidad de esas URLs la fija el proveedor debrid.
- Antes de crear la clave SSH efímera y empujar, `beamup-deploy.yml` ejecuta
  `npm test` y `node scripts/http-smoke.js` (hermético, sin red real): un push
  con pruebas en rojo no llega a Beamup aunque `test.yml` sea otro workflow.


## Variables de entorno

Todas son opcionales; sin ninguna, la app funciona con caché y limitador en
memoria.

| Variable | Efecto |
| --- | --- |
| `PORT`, `HOST` | Puerto e interfaz de escucha (`HOST` defecto `0.0.0.0`) |
| `NODE_ENV=production` | Desactiva el modo vista previa embebible |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` (o `KV_REST_API_*`) | Limitador distribuido |
| `RATE_LIMIT_*` | Límites por categoría y margen de consulta a Redis |
| `REQUEST_BUDGET_MS` | Tope de tiempo por petición (1000–120000, defecto 24000) |
| `PUBLIC_ORIGIN` | Origen público fijo (`https://addon.example`) detrás de proxies que no reenvían el host público; en producción se valida que sea host público, mientras en desarrollo se permite un origen local explícito |
| `EUROPEANA_API_KEY` | Habilita Europeana en películas (solo CC0 / dominio público / CC BY / CC BY-SA) |
| `TORZNAB_URL`, `TORZNAB_API_KEY` | Indexador Torznab del servidor (permite URL privada del administrador) |
| `TPB_API_URL` | URL HTTPS completa compatible con `tpb-api/api`; opcional, sin URL no se activa `tpb` |
| `TUNGTUBE_URL`, `TUNGTUBE_API_KEY` | Fuente HLS TungTube contra un endpoint propio con el contrato `/api/streams` (sólo HTTPS público `.m3u8`/`.mp4`); sin URL no se consulta y no se rastrea el sitio público |
| `X1337X_BASE_URL` | Origen HTTPS de 1337x; opcional, conserva `https://1337x.to` si no se define |
| `TPBRUN_BASE_URL` | Origen HTTPS de TPB.run; opcional, conserva `https://tpb.run` si no se define |
| `PROWLARR_URL`, `PROWLARR_API_KEY` | Indexador Prowlarr compatible con Torznab; opcional, sin URL no se consulta |
| `JACKETT_URL`, `JACKETT_API_KEY` | Indexador Jackett compatible con Torznab; opcional, sin URL no se consulta |
| `YGG_BASE_URL` | Espejo HTTPS de Yggtorrent (defecto `https://www.yggtorrent.rest`, respaldo `.my`) |
| `RUTRACKER_RU_REQUIRE_HTTPS` | Defecto `1` (solo HTTPS estricto); `0` permite probar HTTP solo si el puerto 443 no habla TLS |
| `DMHY_BASE_URL` | Origen HTTPS de DMHY (defecto `https://share.dmhy.org`) |
| `TORRENTSOME_BASE_URL` | Dominio HTTPS vigente de Torrentsome (defecto `https://torrentsome276.com`; rota el número) |
| `BT52_BASE_URL` / `BT52_BASE_URLS` | Uno o hasta tres espejos HTTPS de 52BT separados por comas (defecto `https://7e1o9rbz.529075.xyz` y `https://is290ll2.529075.xyz`; el subdominio rota semanalmente) |
| `CLIENT_IP_HEADER` | Cabecera de IP real del proxy de la plataforma (`fly-client-ip`) |
| `TRUSTED_PROXY_CIDRS` | Redes de proxies propios cuyo `X-Forwarded-For` se acepta (el rango interno del proxy de Beamup, si lo conoces) |
| `METRICS_TOKEN` | Habilita `/api/metrics` |
| `AUDIT_IP_SALT`, `AUDIT_LOG=off` | Auditoría |

Variables del despliegue (no las usa la app, las lee el workflow y los
scripts de despliegue): `BEAMUP_GH_TOKEN` (secreto), `BEAMUP_URL`,
`BEAMUP_GITHUB_USER`, `BEAMUP_PROJECT`, `BEAMUP_PUBLIC_HOST`. Ver la sección
de Beamup.

Detalle del limitador y del coste en Redis en
[docs/operations.md](operations.md).

## Tráfico por búsqueda

Cada búsqueda de Stremio cuesta ~170 KB de descarga de fuentes y ~50 ms de CPU
(medido con los fixtures).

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

`GET /api/status` devuelve `startedAtMs`, `uptimeSeconds` y `commit` (si está
disponible). Para comprobar el arranque usa `GET /health`.

## Limitaciones de Beamup

- **Una instancia**: la caché en memoria no se comparte. Con varias
  instancias hace falta Redis para el límite y no hay caché distribuida.
- **Cuotas**: Beamup admite 20 apps y 1 GB por app sin
  cuota de peticiones. El servicio es compartido y no ofrece acuerdo de nivel de servicio (SLA).
- **El despliegue puede quedarse atrás sin avisar en el addon**: un rechazo del
  `pre-receive hook` tras el build deja la versión anterior sirviendo. Se detecta
  con `node scripts/beamup-live-version.js <URL>` (`behind=sí`) o mirando
  `startedAt` en `/api/status`, que es cuándo arrancó el contenedor en línea. El
  reintento automático lo vuelve a intentar cada 30 minutos.
- **Tráfico volumétrico**: ningún limitador dentro del proceso sustituye al
  WAF/límites del borde de la plataforma.
