# Magnetar

Addon para **Stremio** con buscador de torrents en varios idiomas, listas base de Cinemeta y catálogos de Nuvio integrados por proxy, MP4 de Internet Archive e **Intelligent Debrid Search (IDS)** con 12 servicios debrid de la cuenta del usuario. Incluye tres páginas estáticas: la portada (`/`) con buscador de torrents por nombre, ID de TMDb e ID de IMDb (además del contador de horas en línea y la meta de donaciones), el configurador del addon (`/configure`) y la página de apoyo (`/donation`). El repositorio **no aloja vídeos**: ofrece enlaces magnet/torrent y, si se configura debrid en Stremio, enlaces directos del servicio del usuario. No se garantiza disponibilidad, reproducción ni ausencia de publicidad de terceros.

> **Alcance real del repositorio web.** Esta rama no incluye la SPA de catálogo con reproductor de iframes y favoritos. `public/index.html` es la portada con buscador de torrents por Nombre / ID TMDb / ID IMDb, el contador de horas en línea y el progreso de la meta de Ko-fi; `addon.html` es el configurador del addon. Si buscas la web antigua, no está aquí: los módulos `public/js/app.js`, `views/`, `router.js`, `store.js`, `providers.js` y compañía no existen en este árbol.

## Características

- **Addon de Stremio** (`/manifest.json`, `/:token/manifest.json`, `/stream/...`, `/catalog/...`) con búsqueda en torrents: 54 adaptadores predeterminados, Torznab opcional, seis listas base de Cinemeta y proxy de catálogos anunciados por Nuvio.
- **Filtros de audio y calidad**: 31 idiomas de audio y 2160p/1080p/720p/otros, con orden por seeders o calidad y límite de resultados.
- **MP4 de Internet Archive** y colecciones abiertas (Library of Congress, NASA, Europeana) cuando hay coincidencia verificada.
- **Intelligent Debrid Search (IDS)** con 12 servicios opcionales: cuando un servicio puede consultar su caché, busca hasta 100 torrents elegibles, promueve los hits aunque estén fuera del límite visible y resuelve los mejores. Los servicios sin sonda solo intentan hasta tres resultados visibles para no añadir magnets extra a la cuenta. Detalle en [docs/debrid.md](docs/debrid.md).
- **Configurador** en `/configure` (y `/:token/configure`) que genera el enlace de instalación con la configuración codificada en la ruta; no expone la lista de proveedores.
- **Buscador web en `/` solo con Nombre, ID TMDb e ID IMDb** (Película o Serie con temporada/episodio), sin cuenta ni debrid: autocompletado de títulos, elección de ficha si varias obras comparten nombre exacto, cruce entre IDs (`409` si contradicen obras distintas) y tarjetas con calidad, tamaño, seeders reales o «sin dato», audio, `Sub …`, fuente y magnet saneado para abrir o copiar. Usa los proveedores torrent del servidor (sin fuentes de MP4 abiertos); sin credencial TMDb en el servidor, un ID TMDb solo se resuelve cuando va acompañado del nombre o del ID de IMDb y Cinemeta declara `moviedb_id`.
- **Página de apoyo** en `/donation` y, en la parte inferior de `/`, contador de horas en línea con el progreso estimado de la meta de Ko-fi ([docs/kofi-goal.md](docs/kofi-goal.md)).
- **Rate limiting de entrada** por IP y categoría, en memoria o distribuido con Upstash/KV ([docs/operations.md](docs/operations.md)).
- **Sin build**: nada que compilar en el frontend; el backend usa `undici` e `ipaddr.js` como únicas dependencias de producción.

## Fiabilidad de las fuentes

Los enlaces son resultados de **terceros**, no servidores verificados en tiempo real. El addon valida HTTPS, los identificadores y la compatibilidad por tipo de contenido; la disponibilidad, el audio, la calidad y la publicidad dependen de cada fuente.

- Un `200` o un magnet no confirman que el torrent tenga pares ni que el vídeo se reproduzca. La app no promete disponibilidad.
- Una búsqueda vacía es distinta de una caída de fuentes: los errores devuelven `503`/`504` con `Retry-After` y **no se cachean**, para que el cliente reintente; las respuestas parciales también se marcan y no se guardan.
- Las respuestas con resultados se cachean 15 min en memoria y con `s-maxage` en hosts con CDN; las vacías, 1 min. En Beamup el nginx del borde cachea 2 h ignorando `Cache-Control` (ver [docs/deploy.md](docs/deploy.md)).
- La metadata de Cinemeta se comparte entre configuraciones para el mismo título y las peticiones iguales se coalescen dentro de una instancia; no hay caché distribuida.

Consulta la [arquitectura](docs/architecture.md), la [lista de comprobación antes de publicar](docs/reliability.md), la [auditoría del solicitador de torrents](docs/torrent-provider-audit.md), el [historial de proveedores](docs/provider-history.md), la [operación de rate limiting/monitorización/auditoría](docs/operations.md) y los [servicios debrid](docs/debrid.md). Las pruebas controladas y el historial no sustituyen una comprobación actual en vivo.

## Seguridad y privacidad

- En torrents P2P, otros pares y trackers pueden ver la IP del usuario (y la del servidor cuando la petición sale de ahí). El addon no puede garantizar la privacidad de la aplicación cliente ni de las fuentes externas. La configuración de `/configure` y las preferencias de música se guardan en `localStorage` del navegador, accesible para scripts del mismo origen y otros usuarios del dispositivo.
- La app **no ejecuta vídeos ni iframes de proveedores**: devuelve enlaces que abre el cliente de Stremio. La CSP sigue sin permitir scripts inline y limita `frame-src` a HTTPS porque el addon puede devolver enlaces externos, pero el addon en sí no los incrusta.
- Las respuestas incluyen políticas de contenido, permisos y referente; en Vercel se añade HSTS. El servidor local no fuerza HTTPS: en producción debe estar detrás de TLS. Las imágenes de metadatos se restringen a URLs HTTPS sin credenciales ni direcciones IP o nombres locales evidentes; no se verifica su DNS y pueden seguir conectando con terceros.
- La CSP no permite scripts inline; aún permite estilos inline (interfaz del configurador), imágenes HTTPS y frames HTTPS. No es una garantía contra todas las inyecciones, pero reduce el impacto de un fallo en las páginas estáticas.
- Si configuras un servicio debrid con tu cuenta, tu clave viaja codificada en el enlace de instalación del addon: trátalo como una contraseña y no lo compartas (quien lo tenga podrá usar tu cuota debrid). El servidor solo la usa para pedir al servicio; nunca aparece en los streams, los diagnósticos ni los logs de auditoría, y cualquier URL de descarga que la contuviera literalmente se descarta. Las respuestas de streams con debrid no se cachean (`no-store`), hay un límite de 30 mejoras por minuto y credencial, y `/configure` no carga analíticas de terceros. Las peticiones salen desde el servidor, así que el servicio ve la IP del servidor y registra en tu cuenta los magnets añadidos o resueltos. Detalle en [docs/debrid.md](docs/debrid.md).
- El límite de entrada usa por defecto la IP del socket y distingue rutas caras (`stream`: 30/min) de catálogos, métricas y estáticos, con límite global adicional, `Retry-After` calculado y ventana deslizante; en IPv6 agrupa por `/64`. Sin almacén externo es por proceso; definiendo `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` (o `KV_REST_API_*`) los contadores se comparten entre instancias en Redis, con degradación auditada al límite local si Redis falla. Para no agotar la cuota gratuita de Upstash, cada instancia cuenta primero en memoria y solo consulta Redis cuando un cliente se acerca a su límite (`RATE_LIMIT_REMOTE_MARGIN`, 10 peticiones por defecto): el tráfico normal no gasta comandos y el límite distribuido se sigue respetando. `/health` está exento para la monitorización externa, `/api/metrics` solo existe si se define `METRICS_TOKEN`, y los rechazos y fallos del almacén se auditan en JSON sin IPs ni tokens en claro. Detalle, variables y límites de esta protección en [docs/operations.md](docs/operations.md). No confía en `X-Forwarded-For` salvo que el administrador configure `TRUSTED_PROXY_CIDRS` como lista separada por comas de redes CIDR **de proxies bajo su control** (por ejemplo `10.0.0.2/32,2001:db8::1/128`). El proxy debe agregar el origen real al extremo derecho de la cadena y no permitir acceso directo que lo suplante. No uses rangos amplios o redes de clientes como proxies confiables. Configura redes solo después de verificar la topología real; con proxies no configurados, muchos clientes pueden compartir el límite de una IP del proxy. En Vercel u otras plataformas, aplica además límites/WAF en el borde y consulta su documentación para la identidad del cliente: esta configuración no proporciona por sí sola protección global contra abusos.

## Qué cuesta y qué financia la meta

El proyecto pide 50 USD para el servidor. **Cuánto duran y qué incluyen está
explicado con cifras medidas** (fuentes consultadas por búsqueda, CPU, tráfico
y meses por host) en [docs/costes.md](docs/costes.md): 50 USD son ~10 meses de
un VPS de 5 USD/mes, no hay sueldos ni pago por contenido, no se promete
disponibilidad y no se puede garantizar la legalidad en todos los países.

## Ejecutar

Requiere Node.js 18.17 o superior (probado en 18, 20 y 22). El despliegue de referencia del backend es **Beamup** (`*.baby-beamup.club`, el servicio gratuito que Stremio recomienda para addons) con el buildpack de Node; la app también funciona en el plan free de Render, Railway, Koyeb, Fly.io, Netlify y Dokku. Pasos, caché del proxy y límites de cada uno en [docs/deploy.md](docs/deploy.md).

```bash
npm ci --ignore-scripts
npm start
# http://localhost:3000
```

El backend usa `undici` e `ipaddr.js` para comprobar destinos DNS/IPv4/IPv6 y aplicar límites al transporte. Las páginas siguen sin build ni dependencias de navegador. Servir sólo `public/` con un servidor estático muestra el configurador, pero el enlace de instalación y el addon necesitan el backend (`/manifest.json`, `/stream`, `/catalog`).

Variables de entorno locales: `PORT` (por defecto `3000`) y `HOST` (por defecto `0.0.0.0`).

## Despliegue en Beamup (recomendado)

Beamup ejecuta el repositorio con el **buildpack de Node** de Dokku: no hay que
elegir runtime ni imagen, sólo tener `package.json`, `Procfile` y no poner un
`Dockerfile` en la raíz. Al terminar, Beamup valida el manifiesto desplegado y
rechaza el push si no es un addon válido.

### Desde GitHub, pegando sólo un token

`.github/workflows/beamup-deploy.yml` despliega sin terminal y sin claves SSH
manuales: el runner crea una clave efímera, la registra en tu cuenta de GitHub,
**pide a Beamup que la autorice** (`sync-github-keys`, el paso que casi nadie
recuerda: Beamup no lee `github.com/<usuario>.keys` en cada conexión), empuja el
commit, verifica el addon y **borra la clave** al terminar.

1. Crea el token en GitHub: **fine-grained** (*Resource owner* = tu usuario,
   *Repository access* = **Public repositories**, permiso de cuenta **Git SSH
   keys → Read and write**) o **clásico** con el único scope
   **`admin:public_key`**. Cópialo una sola vez.
2. En el repo: **Settings → Secrets and variables → Actions → New repository
   secret**, nombre exacto `BEAMUP_GH_TOKEN` (en **Secrets**, no en
   **Variables**), valor el token. Sólo ahí: el token no se guarda en ningún
   archivo del repositorio.
3. Abre la pestaña **Actions → Desplegar en Beamup → Run workflow**.

El resumen del job te da la URL del addon y el enlace `/configure` para
instalarlo en Stremio. También se ejecuta en cada push a `main` (ignorando
documentación, pruebas y audio). Detalle, variables opcionales y qué hacer si un
job se cancela a medias en [docs/beamup-actions.md](docs/beamup-actions.md).

### Desde tu terminal

```bash
npm install -g beamup-cli        # host: a.baby-beamup.club
node scripts/beamup-check.js     # comprobaciones locales antes de gastar un despliegue
beamup deploy                    # https://<hash-de-tu-usuario>-magnetar.baby-beamup.club
```

- `beamup.json` fija el nombre del proyecto (`magnetar`); un mismo
  repositorio no se puede desplegar dos veces sin `beamup delete`.
- El nginx de Beamup cachea respuestas `200`/`302` **2 h sin mirar
  `Cache-Control`**: el manifiesto, los catálogos y los `stream` se sirven desde
  el borde. Los errores (`503`) no se cachean.
- Variables opcionales con `beamup secrets NOMBRE valor` (`UPSTASH_REDIS_REST_*`,
  `METRICS_TOKEN`…). No se necesita secreto de TMDb para los catálogos.
- El límite por IP necesita saber el rango interno del proxy
  (`TRUSTED_PROXY_CIDRS`); sin él funciona como límite casi global.

`node scripts/beamup-check.js` sin argumentos calcula la URL de tu cuenta y
comprueba el manifiesto en vivo, su caché y el linter que usa Beamup (antes del
primer despliegue avisa de que la app aún no existe). Detalle completo en
[docs/deploy.md](docs/deploy.md); el despliegue automático, con resolución de
problemas y notas de seguridad, en [docs/beamup-actions.md](docs/beamup-actions.md).

## Despliegue en Vercel

El repositorio incluye una configuración técnica de referencia para Vercel en `vercel.json`: la web estática se sirve desde el CDN y las rutas API se enrutan a una función Node.js (`api/index.js`, runtime 22 en Vercel). Revisa la nota de compatibilidad con Vercel antes de alojar allí el backend de búsqueda:

- **Páginas estáticas (`/`, `/donation`, `/configure`, `/:token/configure`, `/css/*`, `/js/*`, `/images/*`, `/audio/*`)**: se sirven desde `public/` en el CDN de Vercel (`outputDirectory: "public"`, `framework: null`). `/` es la portada con buscador de torrents y contador de horas en línea, no la SPA de catálogo.
- **Buscador web (`/api/torrent-search`, `/api/torrent-search/titles`), addon Stremio (`/manifest.json`, `/:token/manifest.json`, `/catalog/...`, `/stream/...`), proxy Cinemeta (`/api/cinemeta/...`) y `/health`**: se enrutan a `api/index.js` (`maxDuration: 60`), compartiendo `addon/http.js` con el servidor local `server.js`. Las rutas públicas usan `s-maxage` y `stale-while-revalidate` para que el CDN de Vercel pueda reutilizar respuestas; las búsquedas `/stream` sin fallos se cachean 15 minutos cuando encuentran resultados y 1 minuto cuando no encuentran; las respuestas parciales no se cachean. La metadata de Cinemeta se comparte 30 minutos entre distintas configuraciones para el mismo título, las respuestas iguales se coalescen dentro de una instancia caliente y las solicitudes `HEAD` no consultan fuentes externas.

### Analítica web

`public/index.html`, `/donation` y el configurador (`public/addon.html`) cargan la integración HTML estática de Vercel Web Analytics desde `/_vercel/insights/script.js`; no se importa `@vercel/analytics/next` ni hace falta instalar el paquete. Activa **Web Analytics** en el dashboard del proyecto de Vercel y vuelve a desplegar para que la ruta del script quede disponible. Son páginas sin rutas internas, así que las cargas de página bastan. `/configure` **no** carga analíticas de terceros desde que puede contener claves debrid. La analítica sirve para medir visitas; no aumenta la capacidad del backend.

### Tráfico concurrente

Los archivos de la web se sirven desde el CDN. Para la API, el caché del CDN ayuda sobre todo cuando muchas solicitudes piden **la misma URL**; la caché en memoria y la coalescencia solo cubren una instancia caliente y no son un almacén distribuido. Por eso, esta configuración mejora los picos repetidos, pero **no garantiza 5.000 búsquedas simultáneas diferentes sin caché**: cada búsqueda puede consultar muchas fuentes externas y está sujeta a los límites de Vercel y de esas fuentes. Para ese patrón hace falta medir en el plan de Vercel que se usará y añadir una caché compartida (por ejemplo Redis) y/o una cola/worker con límites globales, además de una prueba de carga en un entorno de staging. El rate limiting de entrada sí puede compartirse entre instancias con un Redis REST (`UPSTASH_REDIS_REST_*`); la caché de respuestas sigue siendo por instancia y por CDN (ver [docs/operations.md](docs/operations.md)).

**Compatibilidad con Vercel:** este addon consulta sitios externos y analiza sus resultados. Las [guías actuales de uso justo de Vercel](https://vercel.com/docs/limits/fair-use-guidelines) clasifican los *scrapers* como uso no permitido en sus planes; confirma la política antes de alojar ahí el backend de búsqueda. Vercel aún puede servir la parte estática, mientras que el backend debe usar APIs autorizadas y un alojamiento compatible con las condiciones de las fuentes consultadas.

Pasos para desplegar:

1. Importa el repositorio en Vercel (si configuras el **Framework Preset** manualmente en el panel, déjalo en **Other**).
2. *(Opcional)* Define las variables de entorno privadas en **Project Settings → Environment Variables**:
   - `TORZNAB_URL` y `TORZNAB_API_KEY`: añade un endpoint Torznab del administrador en el servidor (puede ser privado/interno; nunca viaja en el token del cliente).
   - `EUROPEANA_API_KEY`: habilita vídeos abiertos de Europeana (solo CC0, dominio público, CC BY o CC BY-SA; se excluyen NC y ND).
   - `PUBLIC_ORIGIN`: origen público fijo (`https://addon.example`) si tu proxy no expone el dominio en `Host`/`X-Forwarded-Host`. Los hosts con IP privada o sufijos `.localhost`/`.local`/`.internal` se rechazan.
   - `REQUEST_BUDGET_MS`: presupuesto total por petición (1000–120000 ms; defecto 24000, y 9000 automáticamente cuando `NETLIFY=true` salvo que lo fijes).
   - `YGG_BASE_URL`: espejo HTTPS de Yggtorrent (defecto `https://www.yggtorrent.rest`, con respaldo `.my`). `RUTRACKER_RU_REQUIRE_HTTPS` vale `1` por defecto (solo HTTPS estricto); `0` permite probar HTTP únicamente si el puerto 443 no negocia TLS, nunca ante un certificado inválido.
   - `DMHY_BASE_URL` (defecto `https://share.dmhy.org`), `TORRENTSOME_BASE_URL` (defecto `https://torrentsome276.com`, cuyo número de dominio rota) y `BT52_BASE_URL` / `BT52_BASE_URLS` (uno o hasta tres espejos HTTPS separados por comas de 52BT, cuyo subdominio `*.529075.xyz` / `*.529076.xyz` rota; defecto `https://7e1o9rbz.529075.xyz` con respaldo `is290ll2.529075.xyz`): dominios HTTPS de fuentes que cambian de dirección.
   - `NYAA_BASE_URL`, `THERARBG_BASE_URL`, `YTS_API_URL`, `TORRENTELA_BASE_URL`, `RUTOR_BASE_URL`, `MEJORTORRENT_BASE_URL`, `DONTORRENT_BASE_URL`, `DIVXTOTAL_BASE_URL`, `ELITETORRENT_BASE_URL`, `HACKTORRENT_BASE_URL`, `PELISPANDA_BASE_URL`, `PASATEATORRENT_BASE_URL`: dominios HTTPS alternativos opcionales. Un `http://` explícito en estos overrides desactiva ese origen: nunca degrada TLS.
   - `UPSTASH_REDIS_REST_URL` y `UPSTASH_REDIS_REST_TOKEN` (o `KV_REST_API_URL` y `KV_REST_API_TOKEN`): activan el rate limiting distribuido entre instancias; sin ellas el límite es por proceso. `METRICS_TOKEN` habilita `/api/metrics` para la monitorización externa y `AUDIT_IP_SALT` protege el hash de IPs de los logs de auditoría. Ver [docs/operations.md](docs/operations.md).
3. Despliega y abre `https://TU-PROYECTO.vercel.app/` para la web o `https://TU-PROYECTO.vercel.app/configure` para instalar el addon en Stremio.

> También puedes desplegar desde la terminal con `npx vercel --prod`.

### Catálogos de Nuvio

El manifiesto del addon mantiene las seis listas base de Cinemeta —pedidas a `https://cinemeta-catalogs.strem.io` (las rutas `/top/…` y `/year/…` dejaron de existir en `v3-cinemeta.strem.io` en diciembre de 2026; el addon usa ese host como respaldo)— y añade los catálogos `movie` y `series` que anuncia `https://catalog.nuvio.tv/manifest.json`. Las solicitudes de esas listas se reenvían desde el backend al endpoint de catálogo correspondiente de Nuvio; las credenciales del cliente no son necesarias. Solo se aceptan metadatos con ID IMDb `tt…`, compatibles con las rutas de streams de Magnetar. El manifiesto y las páginas de catálogo se cachean brevemente por proceso.

La consulta al manifiesto externo debe responder con un manifiesto Stremio válido. Si falla, `/manifest.json` queda marcado `no-store`; Beamup puede ignorar esa cabecera y cachear una respuesta degradada hasta 2 h. Antes de fijar una URL de Beamup, valida el manifiesto con `node scripts/beamup-check.js https://TU-URL`. No se requiere TMDb para los catálogos del addon.
## Estructura

```
public/
  index.html          Portada: buscador por Nombre / ID TMDb / ID IMDb + horas de Vercel + meta de Ko-fi
  addon.html          Página /configure del addon (incluida la sección debrid)
  donation.html       Página /donation con la meta y el estado de la API
  css/                background-music, config (3 hojas), donation, support y torrent-search
  js/torrent-search.js    Buscador de `/`: validación, sugerencias, desambiguación, filtros locales y copia de magnet
  css/torrent-search.css  Estilos del buscador y de la rejilla inferior de `/`
  js/background-music.js  Música de fondo con control de pausa/silencio
  js/vercel-status.js     Contador de tiempo en línea (lee /api/status)
  js/kofi-goal.js         Lectura de /api/kofi/goal y pintado de la barra
  js/donation.js          Lógica de la página de donaciones
  js/analytics-init.js    Inicialización de Vercel Web Analytics
  js/config-*.js          Configurador: tema, i18n, generación del token (con debrid), plataforma y navegación
  images/                 Icono, favicon y logo del addon
  audio/                  Demo instrumental (background-demo.wav)
addon/
  archive.js          Búsqueda de MP4 en Internet Archive
  audit.js            Eventos de auditoría JSON por stdout (sin IPs ni tokens en claro)
  catalog.js          Catálogos Cinemeta del addon
  common.js           Normalización, magnets, trackers y utilidades compartidas
  config.js           Manifiesto, defaults y validación de configuración (incluido el bloque debrid del token)
  debrid.js           Adaptadores de los 12 servicios debrid de la cuenta del usuario (ver docs/debrid.md)
  destinations.js     Validación de destinos públicos y DNS del transporte
  discovery-media.js  NASA/Europeana para películas
  dontorrent.js       DonTorrent: buscador POST, reto SHA-256 y .torrent → magnet
  episodes.js         Coincidencia y selección de episodios
  errors.js           Errores tipados, plazos y señales de cancelación
  feed.js             Extracción acotada de feeds RSS/XML
  http.js             Router HTTP compartido (buscador web, addon Stremio, proxy Cinemeta, `/health` y `/api/metrics`)
  index.js            Fachada pública compatible y coordinación de streams
  languages.js        Detección de etiquetas de audio
  open-cinema.js      Library of Congress Open Cinema
  platforms.js        Catálogos TMDb heredados (no anunciados por el manifiesto) y transporte TMDb del servidor (`requestTmdb`)
  presentation.js     Estilos de presentación de los streams
  provider-gates.js   Cachés y límites por proveedor y proceso
  provider-support.js Contratos de respuesta de proveedores
  providers/          Adaptadores agrupados por familia (anime, general, nyaa, rss, web-search, tsukihime, torznab) y transporte compartido
  rate-limit.js       Rate limiting de entrada por categoría (memoria o Redis REST)
  request-gate.js     Caché/coalescing por proceso para consultas repetidas
  request.js          Scheduler de transporte compartido por origen
  rargb.js            rargb.to: sección cine/TV con seeders reales y magnet en la ficha
  rutracker-ru.js     Tracker ruso rutracker.ru: magnets en la lista y episodios «Сезон/Серия»
  showrss.js          showRSS: feed global de episodios recién publicados con magnet directo
  sources.js          Registro de proveedores; búsqueda IDS sobre candidatos filtrados y mejora debrid si está configurada
  spanish.js          Proveedores en castellano/latino (MejorTorrent, DivxTotal, EliteTorrent, HackTorrent, Pelispanda, PasateaTorrent) y AKA de IMDb
  stream-results.js   Filtrado, ordenación, deduplicación y detalle opcional para el buscador web
  web-torrents.js     `/api/torrent-search` y `/api/torrent-search/titles`: resolución Nombre/TMDb/IMDb y torrents sin debrid
  torrent-file.js     Decodificador bencode acotado, infoHash SHA-1 y fileIdx en packs
  torrent9.js         Buscador francés de torrent9: tabla de resultados y magnet en cada ficha
  torrentby.js        Buscador de torrent.by: magnets, tamaño, seeders y filtros de pack
  torrentsome.js      Torrentsome (coreano): lista `div.topic-item` y hasta 4 fichas `/v/:id` con magnet; visitas no son seeders
  trove.js            Trove Search: magnets, tamaño y seeders del estado RSC de `/search` (una petición, sin fichas)
  kickass.js          Kickass (clon público): magnet de la lista vía `mylink.cloud`, con tamaño y seeders en la tabla
  btsow.js            BTSOW: índice DHT; hash y tamaño en la lista y magnet completo en la ficha `/magnet/detail/<hash>`
  torrentkitty.js     Torrent Kitty: índice DHT con el magnet completo en la propia tabla de resultados
  bt52.js             52BT: BTIH en `/hash/<40hex>` de `article.resource-card`, sin fichas ni seeders inventados
  torlock.js          Torlock: tabla con pares reales y magnet en cada ficha
  uindex.js           Índice DHT de uindex.org: magnet, tamaño y pares reales en la lista
  ygg.js              Yggtorrent (.rest principal, .my respaldo; `YGG_BASE_URL`): buscador y fichas en francés/multilingüe
api/
  index.js            Función serverless (Vercel; la reutiliza Netlify) para rutas dinámicas
addon/
  compat.js           Polyfills de Node 18 (`File`, `AbortSignal.any`) y `runtimeFetch` (fetch de undici)
vercel.json           Despliegue en Vercel (CDN estático + rewrites + headers)
netlify/
  functions/api.js    Adaptador de Netlify Functions sobre api/index.js
beamup.json           Proyecto fijado para Beamup (host de referencia del backend)
.github/workflows/beamup-deploy.yml
                      Despliegue en Beamup desde GitHub con un token (clave SSH efímera)
render.yaml, railway.json, koyeb.yaml, netlify.toml, Procfile, app.json
                      Configuraciones listas para el plan free de cada host (ver docs/deploy.md)
deploy/fly/
  Dockerfile, fly.toml  Imagen y config de Fly.io; fuera de la raíz a propósito (Beamup/Dokku)
scripts/
  beamup-check.js     Verificación previa/posterior al despliegue (buildpack, manifiesto, linter)
  beamup-deploy.js    Registro y revocación de la clave SSH efímera del workflow
server.js             Servidor HTTP sin framework (páginas estáticas, addon Stremio y proxy Cinemeta)
```

Dokku/Beamup eligen el buildpack sólo si la raíz no tiene `Dockerfile`: por eso
la imagen de contenedor vive en `deploy/fly/` y se construye con
`docker build -f deploy/fly/Dockerfile .`. `node scripts/beamup-check.js`
verifica esa condición y el `Procfile` antes de desplegar.

## Aviso legal

Magnetar no aloja, sube ni distribuye contenido. Es un índice de enlaces de terceros (magnets, torrents y, si el usuario lo configura, enlaces directos de su cuenta debrid) que se generan en el servidor y los abre el cliente de Stremio. Verifica la legislación de tu país antes de reproducir contenido protegido por derechos de autor.

## Magnetar para Stremio

Magnetar (`app.magnetar.stremio`, manifiesto `0.0.1`) entrega **torrents con todas las fuentes activadas por defecto**, las listas base de Cinemeta y los catálogos de Nuvio por proxy; también puede añadir MP4 de Internet Archive a las películas cuando encuentra una coincidencia verificada por título y año. Requiere Node.js 18.17+. Ejecuta `npm ci --ignore-scripts` y `npm start` y abre `/configure`. En Vercel, despliega con `vercel.json` y abre `https://TU-PROYECTO.vercel.app/configure`.

### Sin selector de proveedores

- **El usuario nunca elige proveedores de torrents y estos no se muestran en `/configure`.** La página permite ajustar calidad, orden y límite, e idiomas de audio (con filtros rápidos como latino, castellano o español en general). La única elección de servicios visible es la cuenta debrid propia (abajo), porque la clave la aporta el usuario.
- **Fuentes públicas siempre activas (54 proveedores de torrents; 58 fuentes en total con Internet Archive, LOC, NASA y Europeana, que no son indexadores torrent):** Knaben, Black Hole Bay, Torrents-CSV, ApiBay, **YTS**, **SolidTorrents**, **Bitsearch**, **Yggtorrent** (`.rest`/`.my`), EZTV, TheRARBG (con espejo automático **TorrentGalaxy**), **1337x**, **BT4G**, **BTDig**, **TorrentDownload**, **TorrentDownloads**, **LimeTorrents**, **YourBittorrent**, **TorrentFunk**, **Torrentela**, **RuTor**, Nyaa, nekoBT, **AnimeTosho**, **SubsPlease**, TokyoTosho, **AniRena**, **ACG.RIP**, **AcgnX**, **DMHY**, **AnimeGarden**, **Tsukihime**, **Youplex**, **Frozen-Layer**, **torrent.by**, **Torrent9**, **UIndex**, **Torrentsome**, **52BT**, **Trove Search**, **Kickass** (clon público), **BTSOW** (índice DHT), **Torrent Kitty** (índice DHT), **Mikan**, **RuTracker.RU**, **Torlock**, **RARBG**, **showRSS**, **MejorTorrent**, **DonTorrent**, **DivxTotal**, **EliteTorrent**, **HackTorrent**, **Pelispanda** y **PasateaTorrent**. Se consultan en paralelo; si una falla o no responde, las demás siguen entregando resultados.
- **Catálogo siempre disponible, sin claves:** el addon presenta seis listas propias construidas con el catálogo público de Cinemeta (el mismo que resuelve las fichas IMDb de los streams): **Películas populares**, **Series populares**, **Películas recientes**, **Series recientes**, **Películas destacadas** y **Series destacadas**. Cada una pagina con `skip` y acepta filtro por `genre` —o por año en las listas de recientes—; las rutas admiten tanto extras en la ruta de Stremio (`/genre=Drama&skip=100.json`) como parámetros en la consulta. Se sirven desde `GET /catalog/movie|series/<id>.json`, con caché de 10 minutos; si Cinemeta falla, el servidor devuelve un error sin cachear, no una lista vacía. Al elegir una película o serie, la app busca los torrents de ese título con las 58 fuentes activas.
- **Catálogos de Nuvio:** el manifiesto externo `https://catalog.nuvio.tv/manifest.json` declara las listas movie/series que el addon integra con IDs locales prefijados; las peticiones de catálogo se reenvían a Nuvio con sus extras/paginación. Se conservan las seis listas base de Cinemeta. No se necesita clave de TMDb. La conexión y los esquemas actuales de Nuvio deben verificarse en vivo; las pruebas locales usan un manifiesto simulado.
- **Fuentes activadas por el servidor:** si defines `TORZNAB_URL` (con `TORZNAB_API_KEY` opcional) se suma tu endpoint **Torznab**. Las claves y URLs privadas permanecen en el servidor y nunca se codifican en el enlace de Stremio.
- **Compatibilidad con enlaces antiguos:** los tokens anteriores que incluyan campos de selección de proveedores o reproducción siguen siendo aceptados; esos campos se ignoran y se usan las fuentes actuales del servidor.
- **Intelligent Debrid Search (tu cuenta):** en `/configure` puedes activar hasta 3 de 12 servicios (Real-Debrid, AllDebrid, Premiumize, TorBox, Debrid-Link, OffCloud, EasyDebrid, Debrider, Torrin, Put.io, Seedr y PikPak). Los servicios con sonda revisan hasta 100 torrents elegibles y promueven los que ya están en caché `[XX+]`; los demás solo intentan hasta 3 del límite normal y pueden añadir esos magnets a tu nube. Los mejores enlaces directos se anteponen a los torrents. La clave viaja solo dentro de tu enlace de instalación: trátalo como una contraseña. Detalle, credenciales y límites en [docs/debrid.md](docs/debrid.md).

### torrent.by

[torrent.by](https://torrent.by) es un tracker ruso público con magnets visibles en todas sus listas y sin registro. Se integra por su buscador de fichas:

- **Búsqueda real:** `GET /search/?search=<título>` con el título limpio y, en películas, el año (`Clayface 2026`). En series se consulta solo el título y el episodio se filtra después. Los resultados se leen de la tabla de fichas: título, magnet con `infoHash`, tamaño, seeders/leechers y los trackers del propio magnet (más los públicos de siempre). No se usan `/rss.xml` (solo lista las últimas subidas, sin filtro) ni `/d/` (descarga de `.torrent`, que `robots.txt` reserva y aquí no se toca).
- **Filtros:** pasan por los filtros generales (título, año, episodio, calidad e idioma) más la validación de packs: se acepta un pack cuando su propia cabecera declara el episodio pedido (`[02x01 их 10]`, `[01-04 из 04]`, `[S02]` con episodios) y se rechazan las fichas de otra temporada o de episodios vecinos. Los packs multi-episodio sin episodio identificable no se ofrecen, igual que en el resto de fuentes.
- **Idioma:** el tracker publica el doblaje ruso como `| D` (y `MVO`/`DVO`), que se anuncia como **Ruso**; `| Sub` o `| P` no se cuentan como idioma. No se inventan seeders.
- **Límites:** navegación HTML, no API: caché de 20 minutos (5 si está vacía), separación mínima de 2 segundos entre consultas y timeout de 8 s. Si el sitio responde con un reto anti-bot o no responde, las demás fuentes siguen funcionando.

### Torrent9, UIndex y RuTracker.RU

Tres fuentes públicas añadidas en la 1.8.0 tras revisar las definiciones de [Jackett](https://github.com/Jackett/Jackett): se eligieron las que publican magnet utilizable sin cuenta, sin reto anti-bot y con pares reales.

- **Torrent9** ([torrent9.to](https://www7.torrent9.to), francés): `GET /search_torrent/<clave>.html` devuelve la tabla con nombre, fecha, tamaño (`Go`/`Mo`) y seed/leech; el magnet está en la ficha `/torrent/<id>/<slug>`, así que se leen como máximo **6 fichas** por búsqueda. `TRUEFRENCH`/`FRENCH`/`MULTi` se anuncian como **Francés**; `VOSTFR` solo indica subtítulos y no se cuenta como audio. Nunca se descarga el `.torrent` ni se usa la cuenta que ofrece la ficha.
- **UIndex** ([uindex.org](https://uindex.org), inglés): índice de la DHT con la tabla completa en una sola petición (`GET /search.php?search=<texto>&c=0`). Cada fila trae magnet, tamaño y pares reales (con separador de miles). No se visita `/details.php` ni `/download.php`. Su catálogo incluye copias en español y otros idiomas: el idioma se deduce del título y, si no hay etiqueta, el resultado queda como `unknown`.
- **RuTracker.RU** ([rutracker.ru](https://rutracker.ru), ruso): tracker sin registro. Se consulta primero por **HTTPS con certificado válido**; solo si `RUTRACKER_RU_REQUIRE_HTTPS=0` y el puerto 443 no llega a negociar TLS se prueba HTTP en claro (un error de certificado, anti-bot o timeout **nunca** baja a HTTP). `GET /tracker.php?f[]=-1&nm=<texto>&o=10&s=2&tm=-1` ordena por seeders y trae magnet, tamaño y pares. No es `rutracker.org`. Los títulos «Сезон: 2, серия: 3 (из 10)» y «1 сезон / 4 серия из 8» se normalizan a `S02E03` para el filtro de episodio, y los packs de varios episodios se descartan. `MVO`/`DVO`/`Dub` (y «Дубл», «Многоголос») se anuncian como **Ruso**.

Las tres aplican los filtros generales, nunca inventan seeders, usan caché de 20 minutos (5 si está vacía) y fallan de forma aislada: si una no responde, las demás fuentes siguen entregando resultados. RuTracker.RU usa separación mínima de 2 s, UIndex 1,5 s y Torrent9 2,5 s con tope horario, porque necesita una ficha por resultado.

Además se sumaron **Torlock** y **rargb.to**, dos índices que Jackett no cubre y que también publican pares reales:

- **Torlock** ([torlock.com](https://www.torlock.com)): la tabla de `/movie/torrents/<clave>.html` o `/television/torrents/<clave>.html` trae tamaño, seeds y peers; el magnet está en `/torrent/<id>/<slug>.html`, así que se abren como máximo **6 fichas** de las más sembradas. La sección de cine/TV evita adultos y juegos.
- **rargb.to** ([rargb.to](https://rargb.to)): heredero público de RARBG, con secciones `/movies/` y `/tv/` que publican seeds/peers reales y cuya ficha contiene el magnet (también **6 fichas** por búsqueda). Detecta el audio italiano (`iTA`, `ITA-ENG`) y el polaco (`DEVIL-TORRENTS.PL`), etiquetas frecuentes en este índice y hasta ahora sin cobertura.

### DMHY, Torrentsome y 52BT

Tres índices públicos asiáticos integrados a petición del usuario. Los tres entregan magnets reales sin cuenta, no descargan `.torrent`, no sortean retos anti-bot y **dejan `seeders` sin definir** porque ninguno publica pares reales en esas vistas (no se copia el `1` fijo de otros scrapers ni se confunden las visitas de Torrentsome con seeders):

- **DMHY / 動漫花園** ([share.dmhy.org](https://share.dmhy.org), anime): `GET /topics/rss/rss.xml?keyword=<título>&sort_id=2&team_id=0&order=date-desc` (solo 動畫; nunca `31` 季度全集, manga, música ni juegos). El magnet sale de `<enclosure url="magnet:?xt=…">` y el tamaño de `length` o de `File size : …` en MediaInfo. Solo se consulta si Cinemeta declara animación; se descartan rangos (`01-12`, 全集) y se validan alias `中文 / Romaji`, prefijo local `中文名 Romaji - NN`, temporadas `第2季`/`第二季` y episodios `第N集` (con `verified: true` tras comprobarlos). `[CHT]`, `[CHS]`, `简繁`, `BIG5`, `内封` se anotan como **subtítulos en chino** (`[Sub Chinese]`, nunca doblaje); solo `国配`/`中配`/`国语`/`粤配` declaran audio **Chino**.
- **Torrentsome / 토렌트썸** ([torrentsome276.com](https://torrentsome276.com), coreano/multilingüe): `GET /search/index?keywords=<texto>&search_type=0&order=time&page=1`. Su buscador mezcla resultados parciales, así que se filtran localmente categoría (solo cine, drama, película/serie de Netflix, documental y animación; fuera música, cómics, juegos, `19+` y vídeo online), título, año y episodio **antes** de abrir como máximo **4 fichas** `/v/<id>` en el mismo origen HTTPS. La ficha debe traer `magnet:?xt=urn:btih:<40hex>` coherente con `Info Hash`; aporta `<h1 class="text-base">` completo (para títulos recortados con `…`) y `Total Size`. `KORSUB`, `[자막]`, `자체자막` y adjuntos `.smi` se marcan como **subtítulos en coreano** (`[Sub Korean]`); solo `더빙`/`한국어더빙` o las categorías `한국영화`/`한국드라마` declaran audio **Coreano**.
- **52BT** ([7e1o9rbz.529075.xyz](https://7e1o9rbz.529075.xyz), chino/multilingüe): `GET /search-<slug>-1-2-1.html?lang=en` (categoría `1` Film & Television, orden por fecha). Cada `article.resource-card` enlaza `/hash/<40hex>`, del que se construye el magnet con trackers públicos sin abrir fichas; se lee `Size：` y se descartan música, imágenes, libros, archivos, software y adulto. Un HTTP 500, «Internal Server Error», anti-bot o página irreconocible se trata como fallo (nunca como «0 resultados»), prueba el siguiente espejo configurado salvo timeout/cancelación y queda aislado del resto de fuentes. En las sondas de integración los subdominios probados devolvieron HTTP 500; la rotación semanal se actualiza con `BT52_BASE_URL`/`BT52_BASE_URLS` (ver [docs/provider-history.md](docs/provider-history.md)).

Ambas usan caché de 20 minutos (5 si está vacía), separación mínima de 2,5 s con tope horario y fallo aislado.

### Trove Search

[trovesearch.org](https://trovesearch.org) es un agregador público de magnets (más enlaces web y de nube) integrado a petición del usuario. Su búsqueda es una página de Next.js, pero el servidor incrusta el estado de React en `self.__next_f.push` con cada recurso ya resuelto:

- **Ruta usada:** `GET /search?q=<texto>&type=magnet`. Una sola petición por consulta: cada recurso trae `resource_url` (magnet con BTIH), `title`, `seed`, `total_size_bytes` y `resource_kind: "magnet"`. No se abre ninguna ficha `/r/<id>` ni se descarga un `.torrent` (la ficha solo repite el magnet sin trackers). No hay API pública: `/api/...` responde 404.
- **Qué se descarta:** fichas para adultos (códigos JAV, «OnlyFans», etc.) antes de comparar, y después todo lo que no pase los filtros generales de título, año y episodio. El índice mezcla películas, series, cursos y packs, así que sin ese filtro un título corto («It») serviría otra cosa.
- **Trackers:** el magnet del listado viene sin `tr`; se reconstruye con los trackers públicos de siempre. El tamaño es el total del recurso y los seeders son los que publica la web (`seed`, no se inventan).
- **Fallos:** un desafío de Cloudflare o un HTML sin recursos ni marca `results-no-results` se registra como error de esa fuente, nunca como «sin resultados». Página de ~0,7 MB con 20 recursos; tope de lectura de 2,5 MB y 4 MiB en el transporte. Caché de 20 minutos (5 si está vacía) y separación mínima de 2 s con tope horario.
- **Límites honestos:** no se puede buscar por ID de IMDb/TMDb ni filtrar por categoría o idioma en el origen; la resolución sale del nombre del release. Su estructura es un payload de Next.js y puede cambiar sin aviso (ver [docs/provider-history.md](docs/provider-history.md)).

### Kickass (clon público)

[Kickass Torrents](https://kkat.net) se integra como buscador general en su versión clon público (`kkat.net`, `kickass.ws`, `kickasstorrents.id`, `kickass.bz`, `kick4ss.com`, `kickasst.net`, `thekat.cc`, `kattracker.com`), porque el dominio original desapareció y los mantenedores de indexadores públicos mantienen este contrato (`usearch/…`). Se consulta en orden y se queda con el primero que responda una tabla reconocible.

- **Ruta usada:** `GET /usearch/<consulta>/?field=seeders&sorder=desc`. Una sola petición: la tabla trae el título completo (`a.cellMainLink` con `title`), el tamaño, la edad y las columnas de seeders y leechers.
- **Magnet:** no está en la fila como `magnet:…`, sino dentro de `a[data-download]` con forma `https://mylink.cloud/?url=<magnet urlencoded>`. Se decodifica el parámetro **en local**: no se sigue el intermediario ni se descarga el `.torrent`. El magnet conserva sus trackers y se le añaden los públicos.
- **Qué se descarta:** las filas de otros capítulos antes de nada (el episodio pedido y los packs de temporada se conservan) y después todo lo que no pase título/año/episodio. Sin seeders inventados: los que trae la tabla.
- **Fallos:** un desafío de Cloudflare o un HTML sin la tabla ni el contador de resultados es un error de esa fuente, no un «sin resultados». Caché de 20 minutos (5 si está vacía), separación mínima de 2 s y tope de 180 búsquedas por hora.

### BTSOW (índice DHT)

[btsow.yachts](https://btsow.yachts) (el antiguo `btsow.com` redirige ahí) es un índice de la DHT: casi todo su catálogo lo forma material para adultos, que se descarta por título antes de abrir nada.

- **Lista:** `GET /search/<texto>` devuelve filas cuyo enlace de ficha contiene el hash (`/magnet/detail/<40-hex>`), además de `Size:` y `Convert Date:`. Los títulos intercalan espacios de ancho cero y `_…_` para resaltar la coincidencia; se limpian antes de comparar.
- **Ficha:** el magnet completo no está en la lista. Se abre `/magnet/detail/<hash>` para cada fila que ya pasó título/año/episodio (máximo 10), y de ahí salen el magnet, el tamaño real y los ficheros. Nunca se pulsa «Convert» ni se descarga un `.torrent`.
- **Límites honestos:** no publica seeders y obliga a una petición por resultado; si ninguna ficha entrega magnet se registra el fallo, no un vacío. `BTSOW_BASE_URL` permite fijar otro espejo. Caché de 20 minutos (5 si está vacía), 2,5 s entre consultas y tope de 120 por hora.

### Torrent Kitty (índice DHT)

[Torrent Kitty](https://www.torrentkitty.cam) (`torrentkitty.tv`, `.ink`, `torkitty.com`) es otro índice de la DHT que entrega el magnet en la propia tabla.

- **Ruta usada:** `GET /search/<texto>/` → `table#archiveResult`. Cada fila trae el `magnet:?xt=urn:btih:…` completo (con `dn` y sus trackers) en el enlace «Open», el hash en el enlace «Detail» y la fecha. Una sola petición.
- **Qué no se usa:** el texto «size» de la tabla es el del fichero `.torrent` (unos KB), no el del contenido, así que el tamaño se deja vacío en vez de mostrar un dato falso; el tamaño real está en la ficha, que no se abre. Tampoco se sigue el botón «Download» (dominio externo con publicidad).
- **Ruido:** la barra lateral publica búsquedas recientes para adultos y el índice devuelve fichas adultas con cualquier consulta. Se recorta la lectura al cuerpo de la tabla y se descartan por título (JAV, estudios, etc.) antes de comparar. Caché de 20 minutos (5 si está vacía), 2 s entre consultas y tope de 150 por hora.

### Mikan

[mikanani.me](https://mikanani.me) es un tracker público chino especializado en anime, integrado a petición del usuario aunque AnimeGarden ya lo agrega: aquí se consulta su índice directamente, con una sola petición.

- **Ruta usada:** `GET /Home/Search?searchstr=<texto>` → `table.table-striped`. El título y la ficha comparten `/Home/Episode/<40-hex>`, el magnet está en `a[data-clipboard-text]` («复制磁连») y la tabla publica el tamaño y la fecha. No se descarga el `.torrent` de `/Download/…`.
- **Solo animación:** igual que Tsukihime, Frozen-Layer y DMHY, solo se consulta cuando Cinemeta declara `Animation`/`Anime`; además pasa por `filterAnimeItems`, que valida título, alias «/», secuelas, temporada («第N季») y episodio.
- **Idioma:** CHT/CHS/简繁/双语 se anotan como `[Sub Chinese]` (subtítulos, no doblaje); solo «国配»/«中配» se cuentan como audio chino. No publica seeders: no se inventan. Caché de 20 minutos (5 si está vacía), 2 s entre consultas y tope de 120 por hora.

### showRSS

[showrss.info](https://showrss.info) es un servicio público que agrupa los episodios recién publicados de series de habla inglesa y los sirve en un RSS con el magnet ya incluido.

- **Feed que sí se usa:** `https://showrss.info/other/all.rss` (feed global de episodios). Trae `raw_title` con `SxxExx`, el magnet con `info_hash` y sus trackers. Se leen hasta 300 items.
- **Feed que NO sirve:** `/other/shows.rss` es solo el anuncio de «serie nueva añadida a showRSS», con sinopsis y sin ningún magnet ni episodio; además `/browse?search=` no filtra (devuelve la lista completa A-Z), no hay búsqueda por título utilizable.
- **Por qué encaja aquí:** el feed ya filtra el episodio por título (`S04E06`), así que solo hace falta pasarle los filtros generales de título, temporada/episodio, calidad e idioma. Es una petición por búsqueda (más una por ventana de caché), no una por resultado.
- **Límites honestos:** no publica seeders ni tamaño; el addon no los inventa y los resultados quedan detrás de otras fuentes al ordenar por seeders. **Solo incluye lo recién publicado** (horas o pocos días), así que sirve para «acabo de verlo en la tele» pero no para catálogo antiguo. No tiene películas: la fuente se omite para `movie`. Sin etiqueta de idioma (el feed es en inglés).
- **Caché y ritmo:** 10 minutos (2 si viene vacío), coalescing de peticiones simultáneas y separación mínima de 1 s. `fetch` con timeout de 9 s y tope de 6 MB, porque el feed pesa varios MB.

### DonTorrent

[dontorrent.bargains](https://dontorrent.bargains) es una web española en castellano con ~31.000 películas, ~15.000 series y ~130.000 episodios. Es la fuente que más títulos añade a las búsquedas en español.

- **Buscador:** `POST /buscar` con el campo `valor` (el `GET /buscar/<texto>` devuelve 404 desde hace tiempo; no se usa).
- **Ficha:** `/pelicula/<id>/<slug>` o `/serie/<id>/<id>/<slug>`. La de serie trae una tabla de episodios (`4x05 | Descargar | fecha`) y cada fila tiene su propio enlace de descarga, así que solo se resuelve el capítulo pedido.
- **Descarga protegida:** el enlace no es un magnet, es un botón `a.protected-download[data-content-id][data-tabla]`. Se resuelve con `POST /api_validate_pow.php`: pide un reto (`generate`), se busca un `nonce` tal que `sha256(reto + nonce)` empiece por N ceros (dificultad 3 por defecto, ~4.000 intentos, instantáneo) y se valida (`validate`) para recibir la URL del `.torrent`.
- **`.torrent` → magnet:** el archivo se decodifica con el bencode propio del addon (`torrent-file.js`), de ahí salen el `infoHash` SHA-1 exacto, el tamaño real y el `fileIdx` del vídeo del episodio. Nunca se inventa un hash.
- **Por qué merece la pena:** cubre películas recientes y clásicas que MejorTorrent no publica, y su catálogo de series en español es el más amplio de las fuentes integradas.
- **Título en español:** DonTorrent titula en castellano ("La edad dorada") mientras Stremio pide el nombre original ("The Gilded Age"). Si la fila del buscador no casa, se lee la ficha y se compara su *Título original*; sin eso la serie se quedaba fuera antes de descargar nada.
- **Límites honestos:** el dominio rota casi todas las semanas (se prueban `dontorrent.bargains`, `.meme` y `.gs`, y `DONTORRENT_BASE_URL` permite fijar el vigente). Un dominio caducado que responda con un 200 genérico se detecta por la falta del texto propio del buscador, así que la rotación se activa igual. No publica seeders, así que los resultados no se ordenan por popularidad real. Una ficha necesita ~3 peticiones (búsqueda, ficha y reto + `.torrent`), por eso se limita a 4 fichas y 4 torrents por búsqueda, con caché de 6 horas para los `.torrent` ya resueltos.
- **Seguridad:** la URL del `.torrent` la dicta la respuesta del reto; solo se acepta si es `http(s)` de un host público (se rechazan `localhost`, rangos privados, link-local de metadatos de nube y nombres internos).

### Yggtorrent (`.rest` / `.my`)

Se integra como fuente pública adicional en francés y multilingüe, sin cuenta. **No se trata del YggTorrent privado original**, cuyo cierre fue anunciado; no se ha verificado quién opera estos dominios. Se intenta `https://www.yggtorrent.rest` y, si falla a nivel de red/HTTP anti-bot, `https://www.yggtorrent.my` (o solo el origen fijado en `YGG_BASE_URL`). Se consulta el buscador y hasta cuatro fichas por búsqueda, exclusivamente dentro del mismo origen que respondió (sin redirecciones entre dominios); se extraen magnets, se rechazan categorías ajenas, títulos o episodios incorrectos y para películas se exige el año. Se aplican los filtros habituales y no se inventan seeders ni audio español. Usa caché de 20 minutos (5 si está vacía), con separación mínima de 2 segundos. La disponibilidad y la procedencia de los archivos no están garantizadas.

### Internet Archive

Internet Archive se consulta automáticamente junto a los proveedores existentes y puede aportar enlaces MP4 de películas sin clave ni cuenta. Requiere coincidencia exacta de título y año en búsqueda y metadatos; omite elementos restringidos y archivos marcados privados o de muestra. También se consultan NASA Image and Video Library y Europeana para películas: NASA requiere coincidencia de título/año, archivos MP4 alojados en el CDN oficial y excluye fichas que mencionan derechos de terceros; Europeana requiere `EUROPEANA_API_KEY`, título/año coincidentes, enlace directo de video y licencia abierta reconocida (CC0, dominio público, CC BY o CC BY-SA; se rechazan variantes **NC** y **ND**). Devuelve como máximo un MP4 por ficha y busca hasta cuatro fichas. **No admite series por ahora**: evita confundir una colección o vídeo con el episodio pedido. El idioma, la licencia, la disponibilidad y la reproducción no se verifican. Usa solo contenido que tengas derecho a reproducir. Los resultados se combinan con los torrents, respetando el límite; si hay resultados de ambos tipos se reserva al menos un lugar para cada uno. Las consultas usan caché de 30 minutos (10 si no hay resultados) y los fallos de Archive no impiden mostrar las otras fuentes.

### Bitsearch

Bitsearch usa su API pública HTTPS para buscar películas y episodios por título, con categoría de vídeo, y devuelve hashes, tamaños y seeders cuando están disponibles. Los resultados pasan por los filtros normales de título, año, episodio, calidad e idioma: una etiqueta de subtítulo no garantiza doblaje y los packs sin episodio identificable se rechazan. No requiere clave. La API documenta 200 consultas por IP cada 24 horas; cada instancia limita a 180 por ventana móvil, con caché de 30 minutos (10 si está vacía), agrupación de consultas iguales y separación de 2 segundos. El límite es local: varias instancias que comparten IP pueden agotar la cuota conjuntamente. Si responde 429 o falla, las demás fuentes siguen funcionando. GitHub Actions verificó la API con Sintel, sin descargar contenido; no se verificó reproducción ni cantidad de resultados en español.

### Proveedores en español: MejorTorrent, DivxTotal, EliteTorrent, HackTorrent, Pelispanda y PasateaTorrent (castellano y latino)

Indexan películas, series y anime doblados en castellano y latino (incluidos releases `Dual` y `Trial`). Funcionan sin registro ni clave de API:

- **Títulos traducidos sin falsos positivos:** muchas fichas usan el título en español (*Deadpool y Lobezno*, *Materia oscura*, *La Plataforma*) mientras Cinemeta entrega el inglés. El addon lee los títulos alternativos (AKA) de España y Latinoamérica del `__NEXT_DATA__` público de `https://www.imdb.com/title/<imdb>/releaseinfo/` (caché de 24 h, timeout de 3,5 s, descartando otros idiomas y *working/festival titles*). Un candidato solo se acepta si coincide con el título original, un AKA en español verificado o el `tmdb_id` exacto de Cinemeta, con la temporada pedida y, cuando la ficha o el `.torrent` indica año de estreno, dentro de ±1 año del año de Cinemeta.
- **`infoHash` real y `fileIdx` en packs de temporada (MejorTorrent, DivxTotal, PasateaTorrent):** estos sitios publican archivos `.torrent` (PasateaTorrent se consulta mediante su WP REST `/wp-json/wp/v2/pages` y `/wp-json/wp/v2/series` y reescribe automáticamente enlaces heredados `dl.grantorrent.wf` / `files.pasateatorrent.org` a `https://pasateatorrent.org/files/...`). El servidor descarga como máximo 4 `.torrent` por sitio y consulta (máx. 4 MiB cada uno, caché de 6 h), decodifica bencode con límites de profundidad y tamaño, calcula el **SHA-1 v1 exacto del diccionario `info`**, obtiene el tamaño real del archivo de vídeo y, si el episodio está dentro de un pack de temporada, fija **`fileIdx`** en la raíz del stream para que Stremio reproduzca ese episodio y no el archivo mayor del pack. Se rechazan packs sin un episodio inequívoco y releases que solo contienen `.rar`/`.zip`.
- **EliteTorrent (castellano, latino y VOSE):** consulta su buscador HTML `/?s=...` en `elitetorrent.wf`, identifica idioma por bandera (`espanol.png`, `latino.png`, `vose.png`, `ingles.png`) y metadatos de ficha (`Fecha:`, `Tamaño:`, `Idioma:`, `Calidad:`), extrae el magnet directo o decodifica el `.torrent` del mismo dominio cuando la ficha no publica magnet.
- **HackTorrent y Pelispanda (latino y dual sin llamadas a acortadores):** ambos usan el motor `/wp-json/wpreact/v1/search` validando `tmdb_id` frente a `moviedb_id` de Cinemeta, leen magnets directos en `/movie/{slug}` y `/anime/{slug}` (limpiando trackers truncados al final del enlace) y, en `/serie/{slug}/`, desencriptan localmente los enlaces `acortalink.net/s.php?i=...` con AES-256-CBC sin hacer peticiones externas al acortador.
- **Trackers y seguridad:** antepone trackers públicos activos (OpenTrackr, Stealth, torrent.eu.org, Exodus) a los del `.torrent` o magnet. Todos los enlaces `.torrent` se validan para apuntar únicamente a HTTPS en el mismo dominio del sitio.
- **Idioma y seeders:** se etiqueta Castellano o Latino según corresponda (`Dual`, `Trial`, `Latino/Japonés`, `Latino/Inglés`); `VOSE` o `Subtitulado` nunca cuentan como doblaje. Como estas webs no publican seeders, no se inventa un `👤 1`: cuando hay más resultados que el límite elegido, se reserva hasta un tercio del cupo para el doblaje en español para que no quede oculto detrás de torrents en inglés con más seeders.
- **Rotación de dominios:** si un dominio falla o muestra un desafío anti-bot, se prueba el siguiente espejo y el fallido queda en pausa 10 minutos. Opcionalmente `MEJORTORRENT_BASE_URL`, `DONTORRENT_BASE_URL`, `DIVXTOTAL_BASE_URL`, `ELITETORRENT_BASE_URL`, `HACKTORRENT_BASE_URL`, `PELISPANDA_BASE_URL`, `PASATEATORRENT_BASE_URL` y `TORRENTELA_BASE_URL` fijan un dominio HTTPS concreto.
- **YourBittorrent, TorrentFunk y Torrentela desde servidor:** si el proyecto se despliega en un datacenter (Vercel y similares), estos sitios pueden devolver vacío o bloquear la IP; las demás fuentes siguen respondiendo. YourBittorrent y TorrentFunk permiten solicitar la lista blanca de la IP del servidor desde su página de API.

### Indexadores internacionales y de anime

- **YTS (`movies-api.accel.li` / `yts.pw`)** busca películas directamente por `query_term=tt...` en su API JSON v2, verificando `imdb_code` exacto y etiquetando idioma según el campo `language` de la película (`YTS_API_URL` opcional).
- **SolidTorrents (`solidtorrents.eu`)** consulta `/api/v1/search?sort=seeders` descartando categorías ajenas a vídeo.
- **BT4G (`bt4gprx.com`), TorrentDownload (`torrentdownload.info`), TorrentDownloads (`torrentdownloads.pro`) y LimeTorrents (`limetorrents.fun`)** consultan sus feeds RSS ordenados por seeders, reconstruyendo magnets con trackers públicos y filtrando categorías de software/música/adulto.
- **YourBittorrent (`yourbittorrent.com/api/search.json`) y TorrentFunk (`www.torrentfunk.com/api/search.json`)** usan su API JSON pública (sin clave, CORS abierto, `sort=seeds`) filtrando por `category=movies` o `category=television` y verificando `category_id` 1/3/6 para excluir música, juegos, software, libros y adultos. Reconstruyen el magnet con trackers públicos, respetan su caché recomendada (15 min búsquedas, 5 min vacío) y usan el recuento real `seeds`. Como la búsqueda es por texto, el título y el año se validan después con el mismo filtro estricto que el resto de fuentes (y los torrents sin etiqueta de año no se descartan por año). TorrentFunk publica también búsquedas por RSS (`/rss/<categoría>/<consulta>.xml`), pero se prefiere el JSON porque informa seeders exactos.
- **Torrentela (`torrentela.com`)** no ofrece ni documenta API pública ni feed de búsqueda (`torrentela.com/es/rss.html` solo publica RSS por categoría con los últimos 50 torrents, inservible para buscar un título), así que se lee su página de resultados `/<idioma/all>/torrents/<slug>/lang-all.html` (variante `lang-all`, que no filtra por los idiomas del visitante y conserva los doblajes en español). De la tabla se extraen nombre, tamaño, seeders, pares e idioma por bandera; sin magnet en la tabla, solo se abren hasta **3 fichas** por consulta (`/torrent/<id>/<slug>.html`), y el `infoHash` se toma del magnet o del hash en texto. Un `infoHash` de 40 caracteres es obligatorio, porque Stremio no puede resolver un torrent desde una página. Caché de 20 min, freno de 1,5 s entre consultas y `TORRENTELA_BASE_URL` opcional.
- **RuTor (`rutor.info` / `rutor.is`)** busca películas por ID de IMDb (`/search/0/0/010/2/tt...`) y episodios por título, normalizando numeración cirílica (`[Сезон X, Серия Y]`) y etiquetando pistas rusas y originales (`RUTOR_BASE_URL` opcional).
- **EZTV (`eztvx.to`)** se consulta solo en series mediante `imdb_id` numérico sin el prefijo `tt` y verifica el título devuelto para descartar colisiones de IDs con ceros a la izquierda.
- **TheRARBG (`therarbg.com`, espejo `torrentgalaxy.info`)** busca películas por `imdbid` en su endpoint Torznab y, en series, combina Torznab (`t=search`) con su endpoint Stremio (`/stremio/stream/series/{imdb}:{s}:{e}.json`) para aprovechar también packs de temporada verificados con `fileIdx` (`THERARBG_BASE_URL` opcional).
- **nekoBT (`nekobt.to`)** consulta directamente `/api/torznab/api?t=search` (sin `t=caps`) usando `tmdbid` en películas, `tvdbid` + `SxxExx` en series y `batch=false`, e interpreta el bloque `{Tags:...;A=...}` para distinguir pistas reales de audio (`es419` → Latino, `eses` → Castellano, `ja` → Japonés, `en` → Inglés, etc.) de los subtítulos (`S=` / `F=`).
- **AnimeTosho (`feed.animetosho.net/json`) y SubsPlease (`subsplease.org/api/`)** entregan releases anime verificados con hashes hex/base32 convertidos a `infoHash` de 40 caracteres, destacando entradas SeaDex (`AnimeTosho ★`), leyendo etiquetas de audio cuando el release proviene de nekoBT y excluyendo packs multi-archivo sin `fileIdx`.

- **AcgnX (`acgnx.se`)**: espejo global de Nyaa que reúne lo publicado en Nyaa, Nyaa Sukebei, ACG.RIP y los fansubs chinos, con los nombres de release intactos. Su `/rss.xml` sin parámetros es solo una lista de novedades (inservible para buscar), pero **`/rss.xml?keyword=<título>` filtra de verdad**: devuelve categoría (`NyaaAnime`, `NyaaLive`…), título, tamaño, grupo y el magnet con el `infoHash` ya calculado, así que no se lee ninguna ficha ni se descarga ningún `.torrent`. Se busca por el título limpio y el episodio se valida después con el mismo filtro estricto del addon; en películas se descartan además los releases con numeración de episodio (`S02E11` o `Serie - 11`), que si no pasarían como la obra. Solo se admiten las categorías de anime y acción real: libros, música, software, imágenes y adultos quedan fuera por lista blanca. No publica seeders, así que no se inventa un `👤 0`. Caché de 20 min (5 min si está vacía) y freno de 2 s entre consultas.
- **AnimeGarden (`api.animes.garden`)** busca por el título de Cinemeta en `/resources?search=...&type=动画&pageSize=100&tracker=true`, o filtra por `subject` solo si la metadata ya incluye un ID Bangumi válido, y agrega los resultados de DMHY, Mikan, Bangumi Moe y ANi. Usa el **magnet directo** del campo `magnet` (sin descargar `.torrent`), convierte su BTIH a `infoHash` y conserva los announce del campo `tracker` junto con los trackers públicos del addon. Filtra nombre, año y episodio localmente; no convierte IDs IMDb/TMDb: si no hay un ID Bangumi disponible, busca por nombre. La API no informa seeders: no se muestra un recuento inventado y los resultados pueden quedar detrás de fuentes que sí tienen seeds al ordenar por seeders. Caché de 20 min (5 min si está vacía) y freno de 1 s entre consultas nuevas.
- **Youplex (`youplex.cc/api/torrents`)** usa su API JSON pública para películas (`category=movies`) y TV (`category=tv`), buscando por título y pasando año o temporada/episodio cuando están disponibles. Convierte `infoHash` o el BTIH de `magnetUrl`, conserva los trackers válidos del magnet y agrega los públicos; muestra `seeders` y tamaño solo cuando la API los informa. El addon valida localmente título, año de películas y el episodio exacto, descartando resultados de otro título, episodios vecinos y packs multi-episodio. Caché de 15 min (5 min si está vacía) y separación mínima de 1 s entre consultas nuevas.
- **Tsukihime (`api.tsukihime.org/v1/search/torrents`)** se consulta exclusivamente para títulos cuya metadata de Cinemeta indica `Animation`/`Anime` (tanto series como películas); las películas además deben tener `is_movie=1`. Envía `is_adult=0` y vuelve a comprobar que cada resultado esté completado, no sea adulto ni proceda de Sukebei, y que anime, ID y BTIH coincidan. Para cada candidato consulta `/v1/torrents/{id}` y valida la lista completa de archivos con `selectVideoFile`: en series solo ofrece el archivo de vídeo que identifica la temporada y episodio pedidos, asignando `fileIdx` en packs; rechaza packs, episodios vecinos o archivos que no se puedan verificar. Las películas también validan el vídeo seleccionado y el año frente a la metadata del anime. Etiqueta audio solo desde `audiolangs` (ignora `sublangs`, así que Multi-Sub no se anuncia como doblaje) y no inventa seeders. Limita a 10 detalles por búsqueda, cachea resultados 20 min (5 min vacíos) y detalles 30 min, espacia las peticiones 350 ms y respeta `Retry-After` cuando la API responde 429.
- **Frozen-Layer (`frozen-layer.com`)** es el índice español de anime con subtítulos en español más antiguo en activo (desde 2002) y no pide cuenta para descargar. **Su RSS `/descargas/feed` no sirve**: solo lista novedades con título y sinopsis, sin magnet, sin `infoHash`, sin tamaño y sin búsqueda; el adaptador lee la tabla HTML del buscador (`/buscar/descargas/anime/<texto>?search=Buscar`), que ya publica el magnet de cada fila junto a fansub, fecha, tamaño y pares reales —una sola petición, sin fichas ni enlaces de descarga directa, que no tienen torrent—. El btih de su tabla llega en base32 y se convierte a `infoHash` hex con `hashOf`. **El catálogo es casi todo packs** («Episodio 1 al 26»), así que un pack solo se ofrece si su `.torrent` (máx. 3 por consulta, lector bencode propio) contiene el archivo del episodio pedido, y entonces se asigna `fileIdx` y el tamaño real de ese capítulo. Se compara la cabecera del título token a token (`Naruto Shippuuden` no responde como episodio de `Naruto`) y se descartan las fichas de película dentro de una serie. Solo se consulta cuando Cinemeta marca la ficha como `Animation`/`Anime`: **no es una fuente general**. La web titula en romaji, así que si el título de Stremio está en inglés y no coincide no habrá resultados; el audio se anuncia como **Japonés** (la web es de fansubs subtitulados, no de doblaje) y la resolución, cuando aparece, sale del nombre real del archivo porque la tabla no la publica. Cachea 20 min (5 min si está vacía), con freno de 2 s y tope de 120 consultas/hora.
- **Nyaa** consulta primero el RSS de `https://nyaa.si` (`?page=rss`, que incluye `nyaa:infoHash`, seeders y tamaño, y completa los magnets con trackers públicos). Si `nyaa.si` bloquea la IP del servidor (DDoS-Guard) o no responde en 5 s, pasa a `https://nyaa.media` y, como su RSS omite el infoHash, extrae los magnets con trackers de su tabla ordenada por seeders. Un dominio que falla queda en pausa 10 minutos; hay separación mínima de 2 s entre consultas nuevas y caché de 15 min (5 min si está vacía). `NYAA_BASE_URL` fija opcionalmente un único dominio HTTPS. Solo se admiten Anime (`1_2`, `1_3`, `1_4`) y Live Action (`4_1`, `4_3`, `4_4`), verificando ID y nombre de categoría; se excluyen AMV, Idol/PV, audio, libros, imágenes, software y cualquier categoría de Sukebei.
- **TokyoTosho** consulta `https://www.tokyotosho.info/rss.php?filter=1,7,8,10&magnet=1&terms=...` sin clave de API (no usa la Submit API ni el IRC de `/pico/`). Solo acepta `Anime`, `Raws`, `Drama` y `Non-English` también al parsear `<category>`, excluyendo Hentai, JAV y Batch. Su RSS no publica seeders (no se muestra un `👤 0` falso) y sus hashes base32 se convierten a hex conservando los trackers del magnet. Respeta su límite oficial de **30 peticiones por hora por IP** con caché de 15 min (5 min si está vacía), coalescing de peticiones idénticas y freno al llegar a 30/h por instancia. Un HTTP 500 se registra como fallo de la fuente: no prueba que una búsqueda esté vacía.
- **AniRena (`anirena.com`) y ACG.RIP (`acg.rip`)**: dos indexadores de anime sin registro ni clave. Se busca en `/rss?q=<título>` y `/.xml?term=<título>` respectivamente (ambos filtran de verdad por texto, a diferencia de los RSS de novedades) y se descarta el ruido de las listas antes de pedir nada. Como **ninguno publica el `infoHash` en la lista**, el addon descarga como máximo **2 `.torrent` por consulta** (lector bencode de `torrent-file.js`, máx. 4 MiB) y calcula ahí el SHA-1 v1; ese mismo `.torrent` da el tamaño real y, en packs, el `fileIdx` del episodio. Caché de 20 min y freno de 2 s entre consultas. AniRena aporta los *raws* de Erai-raws (con `[MultiSub]`, que incluye subtítulos en español de España y Latinoamérica) y los exclusivos de encoders que no llegan a Nyaa; ACG.RIP aporta los fansubs en chino (LoliHouse, 喵萌奶茶屋, 绿茶字幕组) que **AnimeTosho dejó de indexar** desde finales de septiembre. El filtro de idioma es de audio: `[MultiSub]` y las etiquetas de subtítulos chinos no se convierten en idiomas de audio, ni se infiere japonés por ser anime. Si el título no declara audio, se clasifica como desconocido; no se inspeccionan pistas multimedia. ACG.RIP no publica seeders, así que no se inventa un `👤 0`. Las etiquetas de audio se basan en lo declarado, no en pistas comprobadas.
- En series, las fuentes que no ofrecen `.torrent` con lista de archivos mantienen la exigencia estricta de `S01E02` o `1x02` y rechazan packs multi-episodio o numeración absoluta sin temporada (`- 37`). Los apóstrofos (`Journey's` / `Journeys`) se normalizan en búsqueda y comparación. Las etiquetas de subtítulos (`Sub. Español`, `Multi-Subs`) nunca cuentan como doblaje; los releases sin etiqueta de audio aparecen cuando «Sin etiqueta» está seleccionado.

### Filtros y pruebas

Los filtros de idioma y calidad afectan a los torrents; el audio y la calidad de los MP4 de Internet Archive no se analizan. El idioma se infiere de etiquetas del release: español latino (Latino/LATAM/ES-LA), castellano (Castellano/ES-ES), español genérico, inglés (English/ENG), francés (FR/FRA), portugués de Portugal o genérico (PT/PT-PT), portugués brasileño (PT-BR/Brazilian), alemán (DE/GER), italiano (IT/ITA), japonés (JP/JPN), coreano (KO/KOR), ruso (RU/RUS) y chino (ZH/ZHO/Mandarin). Desde la 1.7.0 el config cubre además **31 idiomas de audio**: a los anteriores se suman turco (TR), árabe (AR), polaco (PL), húngaro (HU), tailandés (TH), neerlandés (NL), sueco (SV), danés (DA), noruego (NO/NB), finlandés (FI), griego (EL), hebreo (HE), ucraniano (UK), rumano (RO), checo (CS) y tamil (TA/TAM) e hindi (HI/HIN), cada uno con su casilla en `/configure`, su insignia en los resultados y su validación en el servidor. Se reconoce por nombre completo o por código entre corchetes (p. ej. `[Turco]`, `Arabic audio`, `[PL]`, `Tamil audio`, `[TA]`, `Hindi audio` o `[HI]`) y, como en el resto, una mención de subtítulos (`Turco subtitles`, `subs in Hebrew`, `Tamil subtitles`, `Hindi subtitles`) **no** cuenta como idioma de audio. Reinstala el addon en Stremio tras cambiar ajustes.

`npm test` ejecuta las pruebas unitarias y de extremo a extremo con respuestas simuladas (incluidos bencode/`fileIdx`, AKA de IMDb, MejorTorrent, DivxTotal, validación SSRF, Nyaa, TokyoTosho, Tsukihime, Torznab, Internet Archive, rate limiting/monitorización/auditoría, servicios debrid y la UI `/configure` con jsdom). `node scripts/http-smoke.js` comprueba las rutas HTTP, el manifiesto y que `/configure` no expone proveedores de torrents (los servicios debrid de la cuenta del usuario sí se muestran, con su clave solo dentro del enlace generado). GitHub Actions ejecuta las pruebas unitarias y la comprobación HTTP en Node 18, 20 y 22 (`test.yml`), y el despliegue en Beamup (`beamup-deploy.yml`, sólo con el secreto `BEAMUP_GH_TOKEN`). `node scripts/beamup-check.js` reproduce en local las condiciones que exige Beamup antes y después de desplegar.

Los torrents pueden exponer tu dirección IP a otros participantes del enjambre. Si una fuente falla, las demás siguen resolviéndose de forma independiente.

## Novedades de la 0.0.1

**Identidad nueva y reconstrucción de la imagen.** Magnetar deja de arrastrar la identidad de la etapa anterior:

- **ID de Stremio nuevo:** `app.magnetar.stremio` (antes `org.streamflix.torrents`). Esto es deliberado: Stremio trata un ID distinto como otro addon, así que **el enlace de instalación cambia y hay que reinstalar**. El enlace viejo sigue funcionando sobre la app antigua hasta que la borres en Beamup.
- **Versión del manifiesto 0.0.1** (paquete y `package-lock.json` alineados).
- **Iconos redibujados:** imán con destello en `magnetar-icon.png` (256 px), `magnetar-favicon.png` (48 px) y `magnetar-apple-touch-icon.png` (180 px), más la tarjeta social `magnetar-og.png` (1200×630).
- **Páginas reconstruidas:** las tres páginas usan el mismo favicon, `robots` propio y metadatos Open Graph/Twitter con la tarjeta social nueva, para que el enlace se vea presentable al compartirlo.
- Sigue igual lo que importa: torrents, catálogos, debrid, rate limiting y las claves Redis de la meta de Ko-fi (documentadas en [docs/kofi-goal.md](docs/kofi-goal.md)).

## Novedades de la 1.10.0

- **Cambio de nombre: de Torrent Pro a Magnetar.** El addon pasa a llamarse **Magnetar** en Stremio, en la web y en el enlace de instalación: `https://<hash>-magnetar.baby-beamup.club` (projectName `magnetar` en `beamup.json`). El **ID de Stremio se mantiene** (`org.streamflix.torrents`) para no invalidar instalaciones existentes, al igual que las claves Redis de la meta de Ko-fi. El repositorio y el servicio de logs también pasan a `magnetar`.
- **Iconos nuevos** con la misma paleta: `public/images/magnetar-icon.png` (256 px) y `magnetar-favicon.png` (48 px).
- Se incorporan además **1337x** y **BTDig** como fuentes públicas predeterminadas: 1337x lee resultados y magnets de sus fichas (máximo seis fichas por búsqueda); BTDig extrae el BTIH de sus resultados o magnets y no inventa seeders. Ambas pasan por los filtros habituales de título, año y episodio, caché y límites de peticiones. No se sortean retos ni se usan cookies o proxies; un bloqueo se registra como fallo aislado y las demás fuentes continúan. La última sonda pública registrada observó HTTP 403 de Cloudflare en 1337x y una página de posible desafío sin hashes en BTDig, así que la integración está cubierta por pruebas locales simuladas, pero su disponibilidad en vivo no está garantizada. Contratos y limitaciones en [la auditoría](docs/torrent-provider-audit.md) y [el historial de investigación](docs/provider-history.md).

## Novedades de la 1.9.3

Versión 1.9.3 del manifiesto (`org.streamflix.torrents`): se suma **Frozen-Layer** como 44.º adaptador de torrents (48 fuentes con Internet Archive, LOC, NASA y Europeana), solo para fichas de anime. Se evaluó también su RSS (`/descargas/feed`) y **se descartó**: no trae magnet, `infoHash`, tamaño ni búsqueda. El detalle de la comprobación está en [docs/provider-history.md](docs/provider-history.md) y el contrato del adaptador en [docs/torrent-provider-audit.md](docs/torrent-provider-audit.md).

## Novedades de la 1.9.2

Versión 1.9.2 del manifiesto (`org.streamflix.torrents`). Incluye, además de los arreglos de resultados escasos:

- **Tres fuentes nuevas (47 fuentes en total: 43 de torrents más Internet Archive, LOC, NASA y Europeana):** **showRSS** para episodios recién emitidos con magnet en el propio feed, **DonTorrent** para películas y series en castellano (buscador POST, reto SHA-256 y `.torrent` convertido a magnet con el `infoHash` real) y **AcgnX** para anime, cuyo RSS acepta `?keyword=` y ya trae el magnet con su `infoHash`.
- **DonTorrent endurecido tras revisión:** se compara el *Título original* de la ficha cuando el título español no casa con el de Stremio; el pack de temporada no se mezcla con los episodios; un capítulo que la ficha no publica devuelve vacío en vez del capítulo de al lado; los dominios caducados que responden con un 200 genérico no bloquean la rotación; la URL de descarga que devuelve el servidor no puede apuntar a `localhost` ni a rangos privados.
- **Idioma turco más fino:** el marcador `Yerli` («Yerli Film», «Yerli Dizi») cuenta como turco, que antes se perdía y filtraba fuera ese cine.
- **Pruebas de la base 1.9.2:** 173. Las revisiones posteriores amplían esa cobertura; consulta el resultado actual en [fiabilidad](docs/reliability.md) y la [auditoría de adaptadores](docs/torrent-provider-audit.md).

### Diagnóstico de «pocos resultados» o «ningún resultado» (1.9.2)

Estos fallos hacían que Stremio mostrara menos resultados de los que existen, o ninguno, y quedaron corregidos:

- **Episodios con separador distinto:** el filtro solo reconocía `S01E02`. Los releases `S01.E02`, `S01 E02` y `S01-E02` se descartaban y la serie aparecía vacía. Ahora se aceptan esos separadores y siguen rechazándose los packs multi-episodio (`S01E02E03`, `S01E02-E03`, `S01E02.03`).
- **Títulos en otros alfabetos:** la normalización solo conservaba `a-z0-9`, así que un título ruso, japonés o árabe de Cinemeta quedaba vacío y no coincidía con ningún release. Ahora conserva letras y números de cualquier alfabeto, y `&`/`and` se tratan como el mismo título.
- **Resolución sin la letra «p»:** `1080i`, `1080` y `UHD` caían en «otra / desconocida» y desaparecían al marcar solo 1080p/4K. Ahora cuentan como su resolución real.
- **Fichas que nunca se abrían:** torrent9, Torlock y rargb solo abren la ficha de cada resultado para obtener el magnet. Antes leían 6 fichas de las más sembradas **en orden**, así que en una temporada con 8 episodios el capítulo visto podía quedar fuera y la serie parecía no tener fuentes. Ahora se priorizan las fichas que ya declaran el episodio pedido y se leen hasta 12.
- **Límite poco visible:** `/configure` ahora explica que el límite se aplica **después** de filtrar por calidad e idioma y viene en **50** por defecto (antes 30). Con 10 o 20, y varios idiomas marcados, casi todo el cupo se lo llevan los estrenos más sembrados. El valor por defecto del addon sin token también es 50.
- **«Sin etiqueta» importa:** la mayoría de releases no declara audio en el nombre. Si desmarcas «Sin etiqueta» en los idiomas, esos torrents se excluyen aunque encajen por calidad. Es la causa más habitual de «casi nada» en películas recientes.

### Control de errores del addon

- Las rutas de streams validan el ID IMDb y el episodio antes de consultar fuentes (también en `HEAD`). Un ID inválido devuelve `400`, código `INVALID_ID` y `Cache-Control: no-store`.
- La consulta de metadatos tiene un límite de 8,5 segundos; cada adaptador de streams y las consultas HTTP de catálogos tienen un límite de 12 segundos. La mejora debrid posterior a la selección tiene su propio plazo de 15 segundos (ver [docs/debrid.md](docs/debrid.md)). El plazo se propaga a su transporte y colas mediante `AbortSignal`; no se inician nuevos pasos después de vencer. Un transporte personalizado que ignore esa señal sigue fuera de esa garantía.
- Los fallos detectados de proveedores no eliminan los streams de otras fuentes. Una respuesta parcial se entrega con `200` y `no-store`, sin agregar streams ficticios de error.
- Una búsqueda vacía en la que **alguna fuente sí respondió** (aunque devolviera vacío) se entrega como `200` con `{ streams: [] }` para compatibilidad con clientes. Si alguna fuente falló, se responde `no-store` para que una recuperación posterior no quede oculta por la caché; un vacío sin fallos sí se cachea 1 minuto. El `503` (o `504` si hubo tiempo de espera agotado) con `Retry-After: 15` queda reservado para cuando **ninguna** fuente pudo responder o fallan los metadatos.
- Las cachés estrictas de consultas propagan errores en lugar de convertirlos en vacíos cacheados. Se conserva la agrupación de peticiones simultáneas, incluso ante fallos.
- Los mensajes HTTP no incluyen URLs privadas, tokens, cuerpos de las fuentes ni trazas. Los códigos internos distinguen timeout, límite de consultas, rechazo de acceso y JSON inválido. Los fallbacks agotados y los proveedores no aplicables ya no cuentan como respuestas vacías satisfactorias. Los parseos HTML y los contratos externos pueden cambiar: este mecanismo no es un monitor completo de disponibilidad.
- Stremio decide cómo muestra los errores HTTP; no se garantiza que presente el texto de `error` en su interfaz.

Pruebas específicas: `node --test test/torrent-requests.test.js test/upstream-transport.test.js test/addon-errors.test.js test/response-cache.test.js test/vercel.test.js`. La [auditoría](docs/torrent-provider-audit.md) detalla las peticiones de las 42 fuentes torrent, Torznab opcional y sus límites pendientes.

### Meta de Ko-fi

El contador opcional de la meta de compra del VPS se alimenta de webhooks y necesita Redis REST y configuración en Vercel y Ko-fi. Es una estimación de pagos nuevos, no una lectura del saldo histórico. La lectura usa 1 comando (`HMGET`) y se cachea 60 s por instancia; la web la refresca cada 5 min solo con la pestaña visible. Consulta [la guía de activación, coste y conciliación](docs/kofi-goal.md) antes de habilitarlo o enviar pruebas.

### Música de fondo

Todas las páginas incluyen música de fondo con un control para pausar o silenciar. Reproduce `public/audio/toska.mp3` si existe («Toska» de Molchat Doma, aportada por quien despliega) y, mientras no, una demo instrumental generada. Consulta [la guía de música de fondo](docs/background-music.md) para añadir tu archivo y los detalles de derechos de autor.
