# Magnetar

Addon para **Stremio** con buscador de torrents en varios idiomas, fuente HLS de FanPelis, listas base de Cinemeta y catálogos de Nuvio integrados por proxy, MP4 de Internet Archive e **Intelligent Debrid Search (IDS)** con 12 servicios debrid de la cuenta del usuario. Incluye tres páginas estáticas: la portada (`/`) con buscador de torrents por nombre, ID de TMDb e ID de IMDb (además del contador de horas en línea y accesos de apoyo), el configurador del addon (`/configure`) y la página de apoyo y comunidad (`/donation`) con Ko-fi y una dirección de donación cripto. El repositorio **no aloja vídeos**: entrega enlaces de fuentes de terceros, magnets/torrents y, si se configura debrid en Stremio, enlaces directos del servicio del usuario. No se garantiza disponibilidad, reproducción ni ausencia de publicidad de terceros.

> **Alcance real del repositorio web.** Esta rama no incluye la SPA de catálogo con reproductor de iframes y favoritos. `public/index.html` es la portada con buscador de torrents por Nombre / ID TMDb / ID IMDb, el contador de horas en línea y accesos a Ko-fi y a la opción cripto; `addon.html` es el configurador del addon. Si buscas la web antigua, no está aquí: los módulos `public/js/app.js`, `views/`, `router.js`, `store.js`, `providers.js` y compañía no existen en este árbol.

## Características

- **Addon de Stremio** (`/manifest.json`, `/:token/manifest.json`, `/stream/...`, `/catalog/...`) con 79 adaptadores torrent (incluidos Torrentio, Peerflix, TorrentsDB, FreeClaw, Magnetio, Comet, MediaFusion, LatinoBox, TorrentClaw, Meteor y Spanish Streams, addons de Stremio añadidos por decisión del propietario del proyecto), cuatro fuentes abiertas y Torznab opcional (Torznab, Prowlarr y Jackett configurables); TPB API y CPASBIEN quedan opcionales mediante `TPB_API_URL` y `CPASBIEN_BASE_URL`; Torrent Indexer/BluDV se añade como Torznab propio mediante `TORRENT_INDEXER_URL`. Integra además **FanPelis como fuente HLS** desde su endpoint de streams y, opcionalmente, **TungTube** contra el endpoint que configure el operador (`TUNGTUBE_URL`). Las búsquedas torrent solo anidan los once addons de Stremio que autorizó el propietario del proyecto (Torrentio, Peerflix, TorrentsDB, FreeClaw, Magnetio, Comet, MediaFusion, LatinoBox, TorrentClaw, Meteor y Spanish Streams) y nada más; cada uno se puede omitir fijando su `*_BASE_URL=off` (LatinoBox va por defecto con el perfil P2P público de su configurador, en la ruta `/c/<token>`, porque su raíz exige configuración); FanPelis está activo por defecto y una instancia pública PencariMovie puede añadirse opcionalmente mediante `PENCARIMOVIE_URL`. Incluye seis listas base de Cinemeta, proxy de catálogos anunciados por Nuvio y sello de comunidad en Discord (`https://discord.gg/t9CV2jXRVN`) al entregar streams.
- **Filtros de audio y calidad**: 31 idiomas de audio y 2160p/1080p/720p/otros, con orden por seeders o calidad y límite de resultados.
- **MP4 de Internet Archive** y colecciones abiertas (Library of Congress, NASA, Europeana) cuando hay coincidencia verificada.
- **Intelligent Debrid Search (IDS)** con 12 servicios opcionales: cuando un servicio puede consultar su caché, busca hasta 100 torrents elegibles, promueve los hits aunque estén fuera del límite visible y resuelve los mejores. Los servicios sin sonda solo intentan hasta tres resultados visibles para no añadir magnets extra a la cuenta. Detalle en [docs/debrid.md](docs/debrid.md).
- **Configurador** en `/configure` (y `/:token/configure`) que genera el enlace de instalación con la configuración codificada en la ruta; no expone la lista de proveedores.
- **Buscador web en `/` solo con Nombre, ID TMDb e ID IMDb** (Película o Serie con temporada/episodio), sin cuenta ni debrid: autocompletado de títulos, elección de ficha si varias obras comparten nombre exacto, cruce entre IDs (`409` si contradicen obras distintas) y tarjetas con calidad, tamaño, seeders reales o «sin dato», audio, `Sub …`, fuente y magnet saneado para abrir o copiar. Usa los proveedores torrent del servidor (sin fuentes de MP4 abiertos); sin credencial TMDb en el servidor, un ID TMDb solo se resuelve cuando va acompañado del nombre o del ID de IMDb y Cinemeta declara `moviedb_id`.
- **Apoyo en la web y comunidad en Discord**: el enlace opcional de Ko-fi (`https://ko-fi.com/magnetar1`) se muestra en la web; la dirección de donación en **USDT BEP-20 (Binance Smart Chain/BSC)** está en `/donation` y se puede copiar desde la página. El botón copia solo la dirección: verifica que envíes USDT BEP-20 por BSC y no como ERC-20 ni a otra red. Cuando un usuario solicita contenido en el addon, el sello de Magnetar enlaza a la comunidad oficial en Discord (`https://discord.gg/t9CV2jXRVN`).
- **Rate limiting de entrada** por IP y categoría, en memoria o distribuido con Upstash/KV ([docs/operations.md](docs/operations.md)).
- **Sin build**: nada que compilar en el frontend; el backend usa `undici` e `ipaddr.js` como únicas dependencias de producción.

## Proveedores añadidos el 18 de diciembre de 2026

El registro actual queda en **83 fuentes directas** (79 adaptadores torrent y cuatro fuentes abiertas); TPB, CPASBIEN y Torrent Indexer opcionales no se incluyen en ese total.

- **1337x** vuelve al registro predeterminado como adaptador HTML directo: consulta `GET /search/<texto>/1/` y hasta 12 fichas `/torrent/<id>/<slug>/` para obtener el magnet. `hemantapkh/1337x` es referencia del contrato, no una dependencia que se importe o ejecute; el adaptador no utiliza `cloudscraper`, cookies, proxies ni resolución de desafíos. Si el sitio bloquea el servidor, el fallo queda aislado y se registra. El override opcional es `X1337X_BASE_URL` (solo HTTPS).
- **TPB.run (`tpbrun`)** consulta `GET /search?q=<texto>&cat=200` y extrae la tabla HTML sin descargar `.torrent`: conserva el BTIH y el nombre del magnet (`dn`), tamaño y seeders, sanea trackers y valida título/año/episodio. El override opcional `TPBRUN_BASE_URL` sólo acepta HTTPS. La lectura puntual del 18 de diciembre mostró resultados, pero algunas sondas fallaron y la disponibilidad sostenida no está certificada.
- **The Pirate Bay API (`tpb`)** adopta el contrato de `tpb-api/api` (`keywords`, `page`, `sort=seeds` y categoría de vídeo), con un adaptador nativo que no importa el servidor Python, pero **no se activa por defecto**: el repositorio es un servidor Django de 2014 y no se verificó un endpoint público antiguo disponible. Para habilitarlo, el operador debe configurar `TPB_API_URL` con una URL HTTPS compatible; sin esa variable el proveedor se omite y no se realizan peticiones.
- **CPASBIEN (`cpasbien`)** implementa el contrato documentado por un tercero: `POST /` con `torrentSearch`, fichas `/detail/<id>` e info-hash en `/get_torrents/<hash>`. **No tiene endpoint público por defecto** y sólo se activa con `CPASBIEN_BASE_URL` HTTPS válido. Conserva tamaño, seeds y BTIH, filtra título/año/episodio, limita las redirecciones al mismo origen y aplica gate/cooldown ante 429. El contrato no fue validado en vivo contra una instancia; las pruebas usan fixtures y no certifican disponibilidad o reproducción.
- **Torrent Indexer / BluDV (`torrentindexer`)** reutiliza el adaptador Torznab existente con `TORRENT_INDEXER_URL` y `TORRENT_INDEXER_API_KEY`. Requiere una instancia autoalojada compatible; no se afirma que existe una instancia pública disponible. Sin URL no se consulta nada y no se duplican los proveedores Magnetissimo o los demás indexadores Torznab.

## Fiabilidad de las fuentes

Los enlaces son resultados de **terceros**, no servidores verificados en tiempo real. El addon valida HTTPS, los identificadores y la compatibilidad por tipo de contenido; la disponibilidad, el audio, la calidad y la publicidad dependen de cada fuente.

- Un `200` o un magnet no confirman que el torrent tenga pares ni que el vídeo se reproduzca. La app no promete disponibilidad.
- Una búsqueda vacía es distinta de una caída de fuentes: los errores devuelven `503`/`504` con `Retry-After` y **no se cachean**, para que el cliente reintente; las respuestas parciales también se marcan y no se guardan.
- Las respuestas con resultados se cachean 15 min en memoria y con `s-maxage` en hosts con CDN; las vacías, 1 min. En Beamup, `proxy_cache_valid 200/302 2h` es el valor por defecto, pero `Cache-Control` y `X-Accel-Expires` tienen prioridad (ver [docs/deploy.md](docs/deploy.md)).
- La metadata de Cinemeta se comparte entre configuraciones para el mismo título y las peticiones iguales se coalescen dentro de una instancia; no hay caché distribuida.

Consulta la [arquitectura](docs/architecture.md), la [lista de comprobación antes de publicar](docs/reliability.md), la [auditoría del solicitador de torrents](docs/torrent-provider-audit.md), el [historial de proveedores](docs/provider-history.md), la [operación de rate limiting/monitorización/auditoría](docs/operations.md) y los [servicios debrid](docs/debrid.md). Las pruebas controladas y el historial no sustituyen una comprobación actual en vivo.

## Seguridad y privacidad

- En torrents P2P, otros pares y trackers pueden ver la IP del usuario (y la del servidor cuando la petición sale de ahí). El addon no puede garantizar la privacidad de la aplicación cliente ni de las fuentes externas. La configuración de `/configure` y las preferencias de música se guardan en `localStorage` del navegador, accesible para scripts del mismo origen y otros usuarios del dispositivo.
- La app **no ejecuta vídeos ni iframes de proveedores**: devuelve enlaces que abre el cliente de Stremio. La CSP sigue sin permitir scripts inline y limita `frame-src` a HTTPS porque el addon puede devolver enlaces externos, pero el addon en sí no los incrusta.
- Las respuestas incluyen políticas de contenido, permisos y referente. El servidor local no fuerza HTTPS: en producción debe estar detrás de TLS. Las imágenes de metadatos se restringen a URLs HTTPS sin credenciales ni direcciones IP o nombres locales evidentes; no se verifica su DNS y pueden seguir conectando con terceros.
- **OpenPosterDB es opt-in y la imagen no pasa por un proxy de Magnetar:** cuando se activa, el navegador/cliente solicita la imagen directamente a `openposterdb.com`, exponiendo al proveedor y sus proxies la IP, el ID del título y los parámetros de la URL. `ratings.offline` impide generar esas URLs, pero no anonimiza el arte original de Cinemeta/TMDb. Condiciones, términos y límites en [docs/openposterdb.md](docs/openposterdb.md).
- **Pósters sin clave (`posterProvider: 'keyless'`):** modo opt-in sin registro ni API key. En series con IMDb usa el póster vertical de **TVmaze** (`/lookup/shows?imdb=…`; imágenes CC BY-SA servidas desde su CDN) y, cuando falta póster, rellena desde **Wikipedia** (miniatura fair-use del artículo desambiguado por año/tipo). Es la única capa de póster que consulta red en el servidor: gate con caché de 24 h (TVmaze ≥20 llamadas/10 s por IP; Wikipedia con User-Agent identificable), presupuesto de 60 consultas por respuesta y plazos de 6 s en catálogos / 4 s en ficha, con fallback a la meta original ante cualquier fallo. `ratings.offline` y `displayMode: 'info'` lo desactivan por completo, igual que al resto de proveedores de imagen.
- La CSP no permite scripts inline; aún permite estilos inline (interfaz del configurador), imágenes HTTPS y frames HTTPS. No es una garantía contra todas las inyecciones, pero reduce el impacto de un fallo en las páginas estáticas.
- Si configuras un servicio debrid con tu cuenta, tu clave viaja codificada en el enlace de instalación del addon: trátalo como una contraseña y no lo compartas (quien lo tenga podrá usar tu cuota debrid). El servidor solo la usa para pedir al servicio; nunca aparece en los streams, los diagnósticos ni los logs de auditoría, y cualquier URL de descarga que la contuviera literalmente se descarta. Las respuestas de streams con debrid no se cachean (`no-store`), hay un límite de 30 mejoras por minuto y credencial, y `/configure` no carga analíticas de terceros. Las peticiones salen desde el servidor, así que el servicio ve la IP del servidor y registra en tu cuenta los magnets añadidos o resueltos. Detalle en [docs/debrid.md](docs/debrid.md).
- El límite de entrada usa por defecto la IP del socket y distingue rutas caras (`stream`: 30/min) de catálogos, métricas y estáticos, con límite global adicional, `Retry-After` calculado y ventana deslizante; en IPv6 agrupa por `/64`. Sin almacén externo es por proceso; definiendo `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` (o `KV_REST_API_*`) los contadores se comparten entre instancias en Redis, con degradación auditada al límite local si Redis falla. Para no agotar la cuota gratuita de Upstash, cada instancia cuenta primero en memoria y solo consulta Redis cuando un cliente se acerca a su límite (`RATE_LIMIT_REMOTE_MARGIN`, 10 peticiones por defecto): el tráfico normal no gasta comandos y el límite distribuido se sigue respetando. `/health` está exento para la monitorización externa, `/api/metrics` solo existe si se define `METRICS_TOKEN`, y los rechazos y fallos del almacén se auditan en JSON sin IPs ni tokens en claro. Detalle, variables y límites de esta protección en [docs/operations.md](docs/operations.md). Fuera del caso automático de Beamup (socket privado, host Beamup y `X-Forwarded-For` válido), no confía en `X-Forwarded-For` salvo que el administrador configure `TRUSTED_PROXY_CIDRS` como lista separada por comas de redes CIDR **de proxies bajo su control** (por ejemplo `10.0.0.2/32,2001:db8::1/128`). El proxy debe agregar el origen real al extremo derecho de la cadena y no permitir acceso directo que lo suplante. No uses rangos amplios o redes de clientes como proxies confiables. Configura redes solo después de verificar la topología real; con proxies no configurados, muchos clientes pueden compartir el límite de una IP del proxy. Si tienes acceso al proxy, aplica además límites/WAF en el borde y consulta su documentación para la identidad del cliente: esta configuración no proporciona por sí sola protección global contra abusos.

## Apoyo opcional y comunidad

Magnetar es gratuito, sin anuncios ni planes de pago. El botón opcional de Ko-fi (`https://ko-fi.com/magnetar1`) aparece en la web; `/donation` también ofrece una dirección de donación en **USDT BEP-20 (Binance Smart Chain/BSC)** con botón para copiar. Envíala únicamente como USDT BEP-20 por BSC, no como ERC-20 ni a otra red; las transacciones pueden ser irreversibles. No hay sueldos ni venta de contenido, no se promete disponibilidad y las funciones del proyecto son idénticas para todas las personas. En el addon, el sello de Magnetar invita únicamente al servidor oficial de Discord (`https://discord.gg/t9CV2jXRVN`).

## Aportador de torrents a UMBRA (GitHub Actions)

UMBRA (`https://umbra-lat.org`) no publica API: su aporte vive detrás del login.
Y no es un formulario HTML: `/aportar` es un **asistente en JavaScript** que crea
un borrador y lo envía a revisión por JSON en `/api/aportes/…`. El workflow
**Aportar torrents a UMBRA** (`.github/workflows/aportar-umbra.yml`) recorre ese
flujo con la sesión del operador, que existe **solo** como secreto
`UMBRA_COOKIE`. El addon desplegado no participa: no hay cookies en el servidor
ni una ruta HTTP nueva, y sin el secreto el job se detiene antes de tocar la red.

Desde GitHub no hay nada que rellenar: el workflow se ejecuta **solo** (cron dos
veces al día) y, al pulsar *Run workflow*, tampoco pregunta nada.

- `auto` (por defecto): toma los títulos populares de Cinemeta, busca fuente de
  1080p o 4K en castellano/latino, localiza la ficha en UMBRA (o la propone si aún
  no la tiene) y **crea borradores**. Nunca publica. Lo que no tiene release en
  español se salta y se reintenta a los 7 días. Si lo más popular ya está hecho o
  en espera, sigue con las páginas siguientes del catálogo hasta llenar la tanda.
- `descubrir`: comprueba sesión, token CSRF y que el título
  encuentre ficha en el catálogo. No escribe nada.
- `simulacro`: busca el torrent (idiomas y calidades), inspecciona el magnet,
  comprueba duplicados y muestra el cuerpo exacto del aporte. No crea borrador.
- `publicar`: crea el borrador (`POST /api/aportes` con `request_key`
  idempotente) y lo envía a revisión (`POST /api/aportes/<id>/submit`).

Requisito único: guardar la sesión iniciada en **Settings → Secrets and variables
→ Actions → New repository secret** con el nombre exacto `UMBRA_COOKIE`, en
cualquiera de los tres formatos habituales (cabecera `Cookie: nombre=valor; …`,
JSON de EditThisCookie/Cookie-Editor o `cookies.txt` de Netscape); el script
detecta el formato y descarta las cookies de otros dominios y las caducadas. La
sesión dura 7 días como máximo: cuando el job lo avise, hay que copiarla de nuevo.

El contrato completo de la API (ficha, inspección del magnet, duplicados,
borrador, envío y cuerpo del aporte) está en [docs/umbra-api.md](docs/umbra-api.md).
El motor de formularios clásico y la sonda de introspección siguen en
[docs/umbra-aportar.md](docs/umbra-aportar.md).

## Ejecutar

Requiere Node.js 18.17 o superior (probado en 18, 20 y 22). El despliegue de referencia del backend es **Beamup** (`*.baby-beamup.club`, el servicio gratuito que Stremio recomienda para addons) con el buildpack de Node. Pasos, caché del proxy y límites en [docs/deploy.md](docs/deploy.md).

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
- La plantilla de Beamup declara `proxy_cache_valid 200/302 2h`, pero respeta
  las cabeceras de respuesta: `Cache-Control` y `X-Accel-Expires` tienen
  prioridad (la configuración efectiva del servidor no está verificada aquí).
  El manifiesto, los catálogos y los `stream` pueden servirse desde el borde
  cuando sus cabeceras lo permiten; las respuestas de la app con `no-store`
  llevan `X-Accel-Expires: 0` y no se guardan por defecto. Los errores (`503`)
  no entran en esa regla de caché.
- Variables opcionales con `beamup secrets NOMBRE valor` (`UPSTASH_REDIS_REST_*`,
  `METRICS_TOKEN`…). No se necesita secreto de TMDb para los catálogos.
- En proxies genéricos el límite por IP necesita conocer el rango interno del
  proxy (`TRUSTED_PROXY_CIDRS`). Beamup tiene detección automática cuando el
  socket es privado y llega `X-Forwarded-For`; si falta esa cadena, el límite
  usa la IP del proxy y puede ser global.

`node scripts/beamup-check.js` sin argumentos calcula la URL de tu cuenta y
comprueba el manifiesto en vivo, su caché y el linter que usa Beamup (antes del
primer despliegue avisa de que la app aún no existe). Detalle completo en
[docs/deploy.md](docs/deploy.md); el despliegue automático, con resolución de
problemas y notas de seguridad, en [docs/beamup-actions.md](docs/beamup-actions.md).

## Variables opcionales de Beamup

Configúralas en el entorno de la aplicación, nunca en archivos públicos ni en el repositorio.

   - `TORZNAB_URL` y `TORZNAB_API_KEY`: añade un endpoint Torznab del administrador en el servidor (puede ser privado/interno; nunca viaja en el token del cliente).
   - `TPB_API_URL`: URL HTTPS completa de un servidor compatible con `tpb-api/api`; sin ella, el proveedor `tpb` no se activa. `CPASBIEN_BASE_URL` habilita el adaptador CPASBIEN sólo con un origen HTTPS público de instancia compatible. `TORRENT_INDEXER_URL` / `TORRENT_INDEXER_API_KEY` habilitan Torrent Indexer/BluDV como Torznab propio. `X1337X_BASE_URL` permite cambiar el origen HTTPS de 1337x y `TPBRUN_BASE_URL` el de TPB.run.
   - `PROWLARR_URL` / `PROWLARR_API_KEY` y `JACKETT_URL` / `JACKETT_API_KEY`: suman indexadores Prowlarr o Jackett compatibles con Torznab. Son opcionales: si no defines la URL, no se activa ninguna petición adicional.
   - `EUROPEANA_API_KEY`: habilita vídeos abiertos de Europeana (solo CC0, dominio público, CC BY o CC BY-SA; se excluyen NC y ND).
   - `TUNGTUBE_URL` y `TUNGTUBE_API_KEY`: activan la fuente HLS **TungTube** contra un endpoint propio que cumpla el contrato `/api/streams` (ver [más abajo](#tungtube-fuente-hls-opcional)). Sin `TUNGTUBE_URL` HTTPS válida no se hace ninguna petición. No se rastrea `media.tung.download`: su `robots.txt` prohíbe el rastreo.
   - `PENCARIMOVIE_URL`: origen HTTPS público de una instancia PencariMovie autorizada en modo público, sin rutas ni credenciales; ver [PencariMovie](#pencarimovie-fuente-directa-opcional). Sin la variable no se consulta nada.
   - `PUBLIC_ORIGIN`: origen público fijo (`https://addon.example`) si tu proxy no expone el dominio en `Host`/`X-Forwarded-Host`. Los hosts con IP privada o sufijos `.localhost`/`.local`/`.internal` se rechazan como candidatos y, en producción, también como origen configurado; en desarrollo se permite un origen local explícito. Si en producción no queda ningún host público utilizable, el fallback es `localhost` y conviene fijar `PUBLIC_ORIGIN`.
   - `REQUEST_BUDGET_MS`: presupuesto total por petición (1000–120000 ms; defecto 24000).
   - `YGG_BASE_URL`: espejo HTTPS de Yggtorrent (defecto `https://www.yggtorrent.rest`, con respaldo `.my`). `RUTRACKER_RU_REQUIRE_HTTPS` vale `1` por defecto (solo HTTPS estricto); `0` permite probar HTTP únicamente si el puerto 443 no negocia TLS, nunca ante un certificado inválido.
   - `DMHY_BASE_URL` (defecto `https://share.dmhy.org`), `TORRENTSOME_BASE_URL` (defecto `https://torrentsome276.com`, cuyo número de dominio rota) y `BT52_BASE_URL` / `BT52_BASE_URLS` (uno o hasta tres espejos HTTPS separados por comas de 52BT, cuyo subdominio `*.529075.xyz` / `*.529076.xyz` rota; defecto `https://7e1o9rbz.529075.xyz` con respaldo `is290ll2.529075.xyz`): dominios HTTPS de fuentes que cambian de dirección.
   - `NYAA_BASE_URL`, `THERARBG_BASE_URL`, `TORRENTGALAXY_BASE_URL`, `EXTRATORRENT_BASE_URL`, `HDRTORRENT_BASE_URL`, `TAMILMV_BASE_URL`, `TORRENTTIP_BASE_URL`, `BANGUMIMOE_BASE_URL`, `ANILIBRIA_BASE_URL`, `ANIBT_BASE_URL`, `SHANAPROJECT_BASE_URL`, `TORRENTIO_BASE_URL`, `PEERFLIX_BASE_URL`, `TORRENTSDB_BASE_URL`, `FREECLAW_BASE_URL`, `MAGNETIO_BASE_URL`, `COMET_BASE_URL`, `MEDIAFUSION_BASE_URL`, `LATINOBOX_BASE_URL`, `TORRENTCLAW_BASE_URL`, `METEOR_BASE_URL`, `SPANISHSTREAMS_BASE_URL`, `STREMTHRU_TORZ_BASE_URL`, `PIPE_BASE_URL`, `YTS_API_URL`, `TORRENTELA_BASE_URL`, `RUTOR_BASE_URL`, `MEJORTORRENT_BASE_URL`, `DONTORRENT_BASE_URL`, `DIVXTOTAL_BASE_URL`, `ELITETORRENT_BASE_URL`, `HACKTORRENT_BASE_URL`, `PELISPANDA_BASE_URL`, `PASATEATORRENT_BASE_URL`, `CINECALIDAD_BASE_URL`: dominios HTTPS alternativos opcionales. Un `http://` explícito en estos overrides desactiva ese origen: nunca degrada TLS.
   - `UPSTASH_REDIS_REST_URL` y `UPSTASH_REDIS_REST_TOKEN` (o `KV_REST_API_URL` y `KV_REST_API_TOKEN`): activan el rate limiting distribuido entre instancias; sin ellas el límite es por proceso. `METRICS_TOKEN` habilita `/api/metrics` para la monitorización externa y `AUDIT_IP_SALT` protege el hash de IPs de los logs de auditoría. Ver [docs/operations.md](docs/operations.md).

### TungTube: fuente HLS opcional

El addon **no rastrea `media.tung.download`**: ese sitio publica `Disallow: /` en
su `robots.txt` para todos los agentes y su catálogo son estrenos comerciales.
Lo que sí existe es la integración de **tu propio endpoint**, activada por
variables de entorno (igual que `TPB_API_URL` o `CPASBIEN_BASE_URL`). Apagada
por defecto: sin `TUNGTUBE_URL` no se consulta nada.

| Variable | Efecto |
| --- | --- |
| `TUNGTUBE_URL` | Base **HTTPS** pública del servicio (p. ej. `https://media.ejemplo.tld`). Un `http://`, credenciales en la URL, consulta/fragmento o un host interno desactivan el proveedor. |
| `TUNGTUBE_API_KEY` | Opcional. Si se define, se envía como `Authorization: Bearer …`. |

Contrato que debe cumplir ese servidor:

```
GET {TUNGTUBE_URL}/api/streams?type=movie&imdb=tt0111161
GET {TUNGTUBE_URL}/api/streams?type=series&imdb=tt0944947&season=1&episode=2
Accept: application/json

200 { "streams": [ {
      "url": "https://cdn.ejemplo.tld/pelicula/1080.m3u8",
      "name": "1080p",                        // opcional (alias: "label")
      "title": "Latino · 1080p",              // opcional
      "behaviorHints": {                      // opcional
        "notWebReady": true,
        "videoSize": 2147483648,
        "proxyHeaders": { "request": { "Referer": "https://media.ejemplo.tld" } }
      }
    } ] }
```

El addon sólo acepta URLs **HTTPS públicas** con extensión `.m3u8` o `.mp4`
(descarta `http://`, hosts internos, credenciales en la URL y otras
extensiones), limpia títulos y `behaviorHints` (sólo `bingeGroup`,
`notWebReady`, `videoSize` y cabeceras de proxy de una lista blanca), deduplica
y devuelve como máximo **5** resultados, etiquetados `TungTube · HLS`. En series
el id que se envía es siempre el IMDb base; temporada y episodio van en la
consulta. Con IDs de TMDb no se consulta (el servicio indexa por IMDb).

El idioma, la calidad anunciada y la reproducción **no se verifican**: el addon
devuelve lo que declare el endpoint configurado. Usa solo contenido que tengas
derecho a servir.

### PencariMovie: fuente directa opcional

En Stremio los resultados se muestran como **Telegram · Directo**; PencariMovie
es el servidor que proporciona esos enlaces, no una integración oficial de Telegram.

Configura `PENCARIMOVIE_URL` con el **origen HTTPS público** de una instancia
PencariMovie que controles o cuyo uso esté autorizado, por ejemplo
`https://pencari.ejemplo.tld`. Debe estar configurada para servir su addon y
sus descargas sin token de administrador (por ejemplo `PM_PUBLIC=1` en una
versión compatible). Esta opción hace público el acceso a la reproducción de la
instancia: revisa su seguridad y límites antes de habilitarla. No pegues un
token de administrador en Magnetar; las URLs con rutas, credenciales, consulta,
fragmento o destinos internos se rechazan. **Sin esta variable no se hacen
peticiones a PencariMovie.**

Magnetar consulta `/stream/{movie|series}/{id}.json` para IMDb y TMDb, filtra
las tarjetas externas y solo entrega hasta cinco URLs HTTPS del **mismo origen**
con ruta pública `/api/download/<payload>/<archivo>`, sin token ni consulta.
Las URLs de los streams son visibles a los clientes: no son privadas. Los nodos
alternativos, rutas protegidas y enlaces de otros addons se descartan; no se
consultan desde el buscador web de torrents. Los modos `both` y `hls` incluyen
esta fuente; `torrents` no. Las respuestas se marcan `no-store` mientras esté
activa. No se ha verificado reproducción contra una instancia real; el
administrador debe probar su propia instalación y usar contenido autorizado.

### Youplex: fuente directa opcional de prueba

Configura `YOUPLEX_URL` únicamente con el origen HTTPS público de una instancia
Youplex propia o cuyo acceso a la API esté autorizado, sin ruta ni credenciales.
Sin la variable no se hacen peticiones. El código público de Youplex indica
`Disallow: /api/` para robots: no se asume autorización para consultar la instancia
pública del proyecto. La fuente **no es otro addon** y no ejecuta sus scrapers.

La integración consulta `/api/scrape` con un ID de TMDb; para IDs IMDb necesita
`TMDB_API_KEY` o `TMDB_READ_ACCESS_TOKEN` en el servidor para convertir el ID.
Acepta solo HTTPS público HLS/MP4 y el proxy HLS del origen autorizado. Los
resultados pueden contener URLs temporales o cabeceras visibles para el cliente;
las respuestas se marcan `no-store`. Si la fuente falla, las demás continúan.

La página de configuración indica si ambas fuentes están configuradas (sin
revelar URLs ni claves), no si están disponibles. Una fuente configurada se
incluye automáticamente en el modo combinado predeterminado y en el modo de
solo enlaces directos; el modo solo torrents la excluye.

Los resultados de **Youplex** y **Telegram · Directo** muestran «Inglés · audio
sin verificar» como etiqueta solicitada, no como garantía ni filtro de idioma.
Youplex depende de proveedores externos: autorización, disponibilidad, duración
de los enlaces y compatibilidad real con Stremio deben comprobarse para cada
instancia. No se ha probado ninguna instancia real ni se ha desplegado la fuente.

### Catálogos de Nuvio

El manifiesto del addon mantiene seis listas base de Cinemeta —se consultan en `https://cinemeta-catalogs.strem.io`, con `v3-cinemeta.strem.io` como respaldo— y añade los catálogos `movie` y `series` anunciados por `https://catalog.nuvio.tv/manifest.json`. El backend reenvía las solicitudes de esas listas al endpoint correspondiente de Nuvio; las credenciales del cliente no son necesarias. Solo se aceptan metadatos con ID IMDb `tt…`, compatibles con las rutas de streams de Magnetar. Las páginas Cinemeta se cachean 10 minutos por proceso y sus primeras páginas se precalientan al arrancar en producción; si el host primario tarda más de 300 ms, se prueba el respaldo en paralelo. La consulta fría del manifiesto Nuvio solo puede retrasar `/manifest.json` hasta 1,5 s: si excede ese plazo se devuelven enseguida las listas base, mientras la consulta dinámica continúa en segundo plano. Los manifiestos Nuvio anteriores se sirven mientras se renuevan.

Si la consulta Nuvio falla o supera el límite, `/manifest.json` queda marcado `no-store` con `X-Accel-Expires: 0`; nginx no lo cacheará por defecto. Antes de fijar una URL de Beamup, valida el manifiesto con `node scripts/beamup-check.js https://TU-URL` para detectar una respuesta incompleta y comprobar el logo y el linter. No se requiere TMDb para los catálogos del addon.
## Estructura

```
public/
  index.html          Portada: buscador por Nombre / ID TMDb / ID IMDb + tiempo en línea + accesos de apoyo
  addon.html          Página /configure del addon (incluida la sección debrid)
  donation.html       Página /donation con Ko-fi, la dirección cripto y Discord
  css/                background-music, config (3 hojas), donation, support y torrent-search
  js/torrent-search.js    Buscador de `/`: validación, sugerencias, desambiguación, filtros locales y copia de magnet
  css/torrent-search.css  Estilos del buscador y de la rejilla inferior de `/`
  js/background-music.js  Música de fondo con control de pausa/silencio
  js/server-status.js     Contador de tiempo en línea (lee /api/status)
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
  episodes.js         Coincidencia y selección de episodios
  errors.js           Errores tipados, plazos y señales de cancelación
  fanpelis.js         FanPelis HLS: adapta el contrato movie/series e IMDb/TMDb y filtra URLs `.m3u8`/cabeceras
  tungtube.js         TungTube HLS opcional (`TUNGTUBE_URL`): contrato `/api/streams`, sólo HTTPS público `.m3u8`/`.mp4`
  youplex-direct.js   Youplex opcional (YOUPLEX_URL), enlaces directos
  pencarimovie.js     PencariMovie opcional (`PENCARIMOVIE_URL`): streams públicos de Telegram por HTTPS
  feed.js             Extracción acotada de feeds RSS/XML
  http.js             Router HTTP compartido (buscador web, addon Stremio, proxy Cinemeta, `/health` y `/api/metrics`)
  index.js            Fachada pública compatible y coordinación de streams
  languages.js        Detección de etiquetas de audio
  open-cinema.js      Library of Congress Open Cinema
  platforms.js        Catálogos TMDb heredados (no anunciados por el manifiesto) y transporte TMDb del servidor (`requestTmdb`)
  presentation.js     Estilos de presentación de los streams
  provider-gates.js   Cachés y límites por proveedor y proceso
  provider-support.js Contratos de respuesta de proveedores
  providers/          Adaptadores directos agrupados por familia (anime, general, nyaa, rss, web-search, tsukihime, torznab, seadex, zamundalife, filemood, sktorrent, btdirectory, bigfangroup, comando, bt1lou, nnmclub, etc.) y transporte compartido
  rate-limit.js       Rate limiting de entrada por categoría (memoria o Redis REST)
  request-gate.js     Caché/coalescing por proceso para consultas repetidas
  request.js          Scheduler de transporte compartido por origen
  rargb.js            rargb.to: búsqueda `/search/?search=...&category[]=...` con seeders reales y magnet en la ficha
  showrss.js          showRSS: feed global de episodios recién publicados con magnet directo
  sources.js          Registro de proveedores; búsqueda IDS sobre candidatos filtrados y mejora debrid si está configurada
  spanish.js          Proveedores en castellano/latino (MejorTorrent, DivxTotal, EliteTorrent, HackTorrent, Pelispanda, PasateaTorrent, CineCalidad) y AKA de IMDb
  cinecalidad.js      CineCalidad: películas 1080p/4K Dual Latino/Inglés vía WP REST + `/protect/ver.php` del mismo origen
  hdrtorrent.js       HDRTorrent: películas y series en portugués brasileño (`hdrtorrents.net`, `apachetorrents.com`, `redestorrents.com`)
  torrenttip.js       Torrenttip: películas, series, Netflix y anime en coreano/internacional con hash en ficha `/t/<id>.html`
  stream-results.js   Filtrado, ordenación, deduplicación y detalle opcional para el buscador web
  web-torrents.js     `/api/torrent-search` y `/api/torrent-search/titles`: resolución Nombre/TMDb/IMDb y torrents sin debrid
  torrent-file.js     Decodificador bencode acotado, infoHash SHA-1 y fileIdx en packs
  umbra-aportar.js    Parser del formulario de aporte de UMBRA, mapeo de campos, multipart y ranking
  umbra-api.js        Cliente de la API del asistente: fichas, inspección del magnet, duplicados, borrador y envío
  torrent9.js         Buscador francés de torrent9 (`www7.torrent9.to` / `torrent9.app`): tabla y magnet en cada ficha
  torrentsome.js      Torrentsome (coreano): lista `div.topic-item` y hasta 4 fichas `/v/:id` con magnet; visitas no son seeders
  trove.js            Trove Search: magnets, tamaño y seeders del estado RSC de `/search` (una petición, sin fichas)
  kickass.js          Kickass (clon público): magnet de la lista vía `mylink.cloud`, con tamaño y seeders en la tabla
  btsow.js            BTSOW: índice DHT; hash y tamaño en la lista y magnet completo en la ficha `/magnet/detail/<hash>`
  torrentkitty.js     Torrent Kitty: índice DHT con el magnet completo en la propia tabla de resultados
  torlock.js          Torlock: tabla con pares reales y magnet en cada ficha
  uindex.js           Índice DHT de uindex.org: magnet, tamaño y pares reales en la lista
  ygg.js              Yggtorrent (.rest principal, .my respaldo; `YGG_BASE_URL`): buscador con tamaño/seeders reales y fichas en francés/multilingüe
  compat.js           Polyfills de Node 18 (`File`, `AbortSignal.any`) y `runtimeFetch` (fetch de undici)
beamup.json           Proyecto fijado para Beamup (host de referencia del backend)
.github/workflows/beamup-deploy.yml
                      Despliegue en Beamup desde GitHub con un token (clave SSH efímera)
.github/workflows/beamup-retry.yml
                      Relanza el despliegue cada 30 min si la instancia quedó atrás
.github/workflows/aportar-umbra.yml
                      Aportador de torrents a UMBRA con la cookie del secreto UMBRA_COOKIE
Procfile, app.json    Arranque y comprobaciones de salud en Beamup
scripts/
  beamup-check.js     Verificación previa/posterior al despliegue (buildpack, manifiesto, linter, versión servida)
  beamup-live-version.js  Compara la versión de `/health` con la del repositorio (al día / atrasada / sin dato)
  beamup-deploy.js    Registro y revocación de la clave SSH efímera del workflow
  umbra-aportar.js    Aportador a UMBRA por formulario HTML (descubrir / simulacro / publicar)
  umbra-aportar-api.js  Aportador por la API del asistente (descubrir / simulacro / publicar)
  umbra-sonda.js      Sonda de páginas y bundles públicos: formularios, rutas /api y contexto de escritura
server.js             Servidor HTTP sin framework (páginas estáticas, addon Stremio y proxy Cinemeta)
```

Dokku/Beamup eligen el buildpack sólo si la raíz no tiene `Dockerfile`.
`node scripts/beamup-check.js` verifica esa condición y el `Procfile` antes de desplegar.

## Aviso legal

Magnetar no aloja ni distribuye contenido. Es un índice de enlaces de terceros (magnets, torrents y, si el usuario lo configura, enlaces directos de su cuenta debrid) que se generan en el servidor y los abre el cliente de Stremio. El aportador de UMBRA es una herramienta opcional que publica esos enlaces en un tracker de terceros con la cuenta de quien la ejecuta; no sube archivos y la responsabilidad del envío es de esa persona. Verifica la legislación de tu país antes de reproducir contenido protegido por derechos de autor.

## Magnetar para Stremio

Magnetar (`app.magnetar.stremio`, manifiesto `0.0.11`) ofrece como modo predeterminado **torrents + enlaces directos HLS de FanPelis**, las listas base de Cinemeta y los catálogos de Nuvio por proxy; el modo combinado conserva además los MP4 abiertos disponibles (Internet Archive, LOC, NASA y Europeana). Requiere Node.js 18.17+. Ejecuta `npm ci --ignore-scripts` y `npm start` y abre `/configure`. En Beamup, abre `https://7e2a912be9c9-magnetar.baby-beamup.club/configure` después de desplegar.

### Tipos de resultados, sin selector individual de proveedores

- **En `/configure` se elige el modo de resultados:** `both` (torrents + FanPelis HLS, predeterminado), `torrents` (solo torrents) o `hls` (enlaces directos de FanPelis y proveedores opcionales habilitados). Los modos exclusivos omiten los vídeos directos de fuentes abiertas; el modo combinado los conserva junto a torrents y HLS. Los tokens anteriores sin `linkMode` se leen como `both`.
- **El usuario nunca elige proveedores de torrents y estos no se muestran en `/configure`.** Todos los proveedores torrent siguen consultándose automáticamente; el resto de los controles ajusta calidad, orden, límite e idiomas de audio (con filtros rápidos como latino, castellano o español en general). La única elección de servicios visible es la cuenta debrid propia (abajo), porque la clave la aporta el usuario.
- **Fuentes automáticas según el modo:** 68 proveedores de torrents directos (cuando se incluyen torrents), cuatro fuentes abiertas (Internet Archive, LOC, NASA y Europeana, en modo combinado) y **FanPelis** HLS por defecto (en modo combinado o directo), además de TungTube y PencariMovie si el operador los configura. `TPB_API_URL` puede añadir el proveedor opcional **The Pirate Bay API**; `CPASBIEN_BASE_URL` activa **CPASBIEN** y `TORRENT_INDEXER_URL` activa **Torrent Indexer/BluDV** como Torznab propio. Entre los adaptadores directos están Knaben, Black Hole Bay, Torrents-CSV, ApiBay, **YTS**, **SolidTorrents**, **Bitsearch**, **Yggtorrent** (`.rest`/`.my`), EZTV, TheRARBG, **TorrentGalaxy** (RSS), **ExtraTorrent**, **BT4G**, **TorrentDownload**, **TorrentDownloads**, **LimeTorrents**, **YourBittorrent**, **TorrentFunk**, **Torrentela**, **RuTor**, Nyaa, nekoBT, **AnimeTosho**, **SubsPlease**, TokyoTosho, **AniRena**, **ACG.RIP**, **AcgnX**, **DMHY**, **AnimeGarden**, **Tsukihime**, **Youplex**, **Frozen-Layer**, **Torrent9**, **UIndex**, **Torrentsome**, **Torrenttip**, **Trove Search**, **Kickass** (clon público), **BTSOW** (índice DHT), **Torrent Kitty** (índice DHT), **Mikan**, **1337x**, **TPB.run**, **Bangumi.moe**, **AniLibria**, **AniBT**, **ShanaProject**, **SeaDex**, **Zamunda.life**, **FileMood**, **SkTorrent**, **BT Directory**, **BigFANGroup**, **Comando Torrents**, **BT之家 1LOU**, **NNM-Club**, **HDRTorrent**, **Torlock**, **RARBG**, **showRSS**, **MejorTorrent**, **DivxTotal**, **EliteTorrent**, **HackTorrent**, **Pelispanda**, **PasateaTorrent** y **CineCalidad**. FanPelis está activo por defecto; PencariMovie es una integración de addon adicional solo si el operador la configura. Las fuentes torrent siguen consultándose directamente. Si una fuente falla, las demás siguen entregando resultados.
- **Catálogo siempre disponible, sin claves:** el addon presenta seis listas propias construidas con el catálogo público de Cinemeta (el mismo que resuelve las fichas IMDb de los streams): **Películas populares**, **Series populares**, **Películas recientes**, **Series recientes**, **Películas destacadas** y **Series destacadas**. Cada una pagina con `skip` y acepta filtro por `genre` —o por año en las listas de recientes—; las rutas admiten tanto extras en la ruta de Stremio (`/genre=Drama&skip=100.json`) como parámetros en la consulta. Se sirven desde `GET /catalog/movie|series/<id>.json`, con caché de 10 minutos; si Cinemeta falla, el servidor devuelve un error sin cachear, no una lista vacía. Al elegir una película o episodio, además de las fuentes directas se consulta FanPelis para añadir sus enlaces HLS disponibles.
- **Catálogos de Nuvio:** el manifiesto externo `https://catalog.nuvio.tv/manifest.json` declara las listas movie/series que el addon integra con IDs locales prefijados; las peticiones de catálogo se reenvían a Nuvio con sus extras/paginación. Se conservan las seis listas base de Cinemeta. No se necesita clave de TMDb. La conexión y los esquemas actuales de Nuvio deben verificarse en vivo; las pruebas locales usan un manifiesto simulado.
- **FanPelis HLS:** el manifiesto real consultado el 16 de diciembre de 2026 (`com.fanpelis.stremio`, v`0.14.2`) declara el recurso `stream`, tipos `movie`/`series` y prefijos `tt` y `tmdb:`. Sus rutas `/stream/{type}/{id}.json` devuelven `{ streams: [...] }` con `name`, `title`, URL de reproducción y `behaviorHints`; las consultas verificadas incluyeron `tt0133093`, `tmdb:603`, `tt0944947:1:1` y `tmdb:1399:1:1`. En Magnetar, ambos prefijos se aceptan: IDs IMDb usan las demás fuentes compatibles, mientras que un ID `tmdb:` devuelve FanPelis HLS únicamente porque los adaptadores torrent requieren IMDb/Cinemeta. Solo se entregan URLs públicas HTTPS `.m3u8`; se descartan MP4/DASH y otros formatos, se conservan `bingeGroup`, `notWebReady` y `videoSize` validados, y `proxyHeaders.request` pasa por una lista permitida que excluye cookies y credenciales. FanPelis se consulta desde el servidor y el cliente Stremio reproduce la URL HLS resultante. Sus enlaces no se cachean porque pueden ser temporales; los filtros de idioma/calidad del configurador siguen aplicándose a torrents, no a HLS.
- **Fuentes activadas por el servidor:** si defines `TUNGTUBE_URL` (con `TUNGTUBE_API_KEY` opcional) se suma la fuente HLS **TungTube** contra tu endpoint `/api/streams`; el sitio público `media.tung.download` no se rastrea (su `robots.txt` es `Disallow: /`). Si defines `TORZNAB_URL` (con `TORZNAB_API_KEY` opcional) se suma tu endpoint **Torznab**. También puedes configurar **Prowlarr** con `PROWLARR_URL`/`PROWLARR_API_KEY` o **Jackett** con `JACKETT_URL`/`JACKETT_API_KEY`; ambos usan el mismo adaptador Torznab, caché y límites. `TPB_API_URL` habilita el proveedor JSON opcional **The Pirate Bay API** con una URL HTTPS compatible; `CPASBIEN_BASE_URL` habilita **CPASBIEN** y `TORRENT_INDEXER_URL` habilita **Torrent Indexer/BluDV** mediante Torznab. Sin URL no se consulta nada de estos servicios opcionales. Las claves y URLs privadas permanecen en el servidor y nunca se codifican en el enlace de Stremio.
- **Compatibilidad con enlaces antiguos:** los tokens anteriores que incluyan campos de selección de proveedores o reproducción siguen siendo aceptados; esos campos se ignoran y se usan las fuentes actuales del servidor.
- **Validación de releases con srrDB y xREL (opcional, desactivable):** ninguna de las dos es una fuente de streams (no publican magnets ni hashes), pero ambas APIs asocian releases con su IMDb. Magnetar consulta los releases del IMDb pedido a srrDB (caché de 6 horas y ritmo moderado, como pide su política de uso) y busca el título en xREL filtrando por el IMDb de cada release —xREL cubre también releases P2P, no solo de escena—; marca como verificados los candidatos cuyo nombre coincide con uno de esos releases, rescatando resultados en inglés cuando el título localizado de Cinemeta no encaja con el nombre de escena. Nunca descarta candidatos que no coinciden. Se activa por defecto y se desactiva con la casilla de `/configure` (el token guarda `srrdb: false`).
- **Intelligent Debrid Search (tu cuenta):** en `/configure` puedes activar hasta 3 de 12 servicios (Real-Debrid, AllDebrid, Premiumize, TorBox, Debrid-Link, OffCloud, EasyDebrid, Debrider, Torrin, Put.io, Seedr y PikPak). Los servicios con sonda revisan hasta 100 torrents elegibles y promueven los que ya están en caché `[XX+]`; los demás solo intentan hasta 3 del límite normal y pueden añadir esos magnets a tu nube. Los mejores enlaces directos se anteponen a los torrents. La clave viaja solo dentro de tu enlace de instalación: trátalo como una contraseña. Detalle, credenciales y límites en [docs/debrid.md](docs/debrid.md).

### Limpieza anti-protecciones y 9 fuentes directas nuevas sin anidar addons (0.0.2)

En la revisión del 13 de diciembre de 2026 se retiraron del conjunto activo las 7 webs bloqueadas por protecciones anti-bot pesadas, CAPTCHA, PoW o TLS roto desde servidor (`1337x`, `btdig`, `bt52`, `dontorrent`, `tamilmv`, `rutrackerru` y `torrentby`), conservando sus IDs en `KNOWN_PROVIDERS` para que ningún enlace antiguo devuelva HTTP 400 y evitando así degradar la caché de respuestas en Beamup (`diagnostics.failed > 0` → `no-store`). Entonces se mantuvieron las fuentes torrent sin addons anidados: **Youplex** (`youplex.cc/api/torrents`) se conserva como API JSON directa y se suman **9 fuentes públicas directas limpias sin anti-bot**. El 16 de diciembre de 2026 se autorizó una única excepción separada para HLS: FanPelis; el resto de fuentes de torrents siguen siendo APIs/indexadores directos.

- **SeaDex** (`seadex.moe` / `releases.moe`): API PocketBase curada de anime (`/api/collections/torrents/records`), con selección de `fileIdx` sobre `files[]`, tamaño exacto en bytes y marca `[Japanese] [English]` cuando declara `dualAudio: true`.
- **Zamunda.life** (`zamunda.life/api/torrents?q=...`): API JSON pública búlgara/internacional con magnet directo, tamaño y filtrado de categorías de vídeo (`Филми*`, `Сериали*`, `Анимации*`, `Blu-ray`).
- **FileMood** (`filemood.com/result?q=<texto> in:title`): buscador DHT de una sola petición con BTIH de 40 hex en los enlaces de fila, tamaño (`td.dn-size`) y `seeders` reales (`td.dn-status`).
- **SkTorrent** (`sktorrent.eu/torrent/torrents_v2.php`): tracker público checo/eslovaco (`[Czech]`) de una sola petición con BTIH de 40 hex en `details.php?...&id=<hash>`, `Velkost` y `Odosielaju` (seeders reales).
- **BT Directory** (`www.btmulu.cyou` / `.cfd` / `.help` / `.beauty`): índice DHT en inglés/CJK (`/en/search.html?name=...`) con BTIH directo en `/en/hash/<40hex>.html`, insignia `Video` obligatoria y tamaño.
- **BigFANGroup** (`bigfangroup.org` / `www.freebfg.org`): tracker ruso público en `windows-1251` con búsqueda `browse.php?ajax=1` (incluye ID de IMDb) y hasta 4 fichas `details.php?id=...` que exponen `Хэш релиза` (40 hex) sin cuenta ni descarga de `.torrent`.
- **Comando Torrents** (`comando1.com` / `comando.la`): portal brasileño en portugués (`/?s=...`) con cruce de IMDb `tt...` y fichas con magnets directos etiquetados (`DUAL ÁUDIO` / `DUBLADO` → `portugues-br`, `LEGENDADO` → `[Sub Portuguese]`).
- **BT之家 1LOU** (`www.1lou.me` / `.pro` / `.org`): foro público chino/multilingüe (`/search-<hex>.htm`) con hilos que declaran `tt...` y adjuntos `.torrent` crudos (`attach-download-*.htm`, máx. 3 por búsqueda) decodificados localmente para obtener `infoHash` SHA-1 exacto y `fileIdx` en packs.
- **NNM-Club** (`nnmclub.to/forum/tracker.php`): tracker público ruso en `windows-1251` con búsqueda anónima `POST` (`sds=4` *freeleech* sin login, ordenado por seeders reales `td.seedmed`) y decodificación local de `download.php?id=...` (`.torrent`, máx. 3 por búsqueda) con soporte de packs `fileIdx`.

### Torrent9, UIndex, Torlock y rargb.to

Fuentes públicas verificadas que publican magnet utilizable sin cuenta, sin reto anti-bot y con pares reales:

- **Torrent9** ([torrent9.to](https://www7.torrent9.to) / `torrent9.app`, francés): `GET /search_torrent/<clave>.html` devuelve la tabla con nombre, fecha, tamaño (`Go`/`Mo`) y seed/leech; el magnet está en la ficha `/torrent/<id>/<slug>`, así que se leen como máximo **6 fichas** por búsqueda. `TRUEFRENCH`/`FRENCH`/`MULTi` se anuncian como **Francés**; `VOSTFR` solo indica subtítulos y no se cuenta como audio.
- **UIndex** ([uindex.org](https://uindex.org), inglés): índice de la DHT con la tabla completa en una sola petición (`GET /search.php?search=<texto>&c=0`). Cada fila trae magnet, tamaño y pares reales (con separador de miles). No se visita `/details.php` ni `/download.php`.
- **Torlock** ([torlock.com](https://www.torlock.com)): la tabla de `/movie/torrents/<clave>.html` o `/television/torrents/<clave>.html` trae tamaño, seeds y peers; el magnet está en `/torrent/<id>/<slug>.html`, así que se abren como máximo **6 fichas** de las más sembradas.
- **rargb.to** ([rargb.to](https://rargb.to)): heredero público de RARBG (`/search/?search=<texto>&category[]=movies|tv`), con seeds/peers reales y magnet en la ficha (**6 fichas** por búsqueda). Detecta el audio italiano (`iTA`, `ITA-ENG`) y el polaco (`DEVIL-TORRENTS.PL`).

### DMHY y Torrentsome

Dos índices públicos asiáticos que entregan magnets reales sin cuenta, no descargan `.torrent`, no sortean retos anti-bot y **dejan `seeders` sin definir** porque ninguno publica pares reales en esas vistas:

- **DMHY / 動漫花園** ([share.dmhy.org](https://share.dmhy.org), anime): `GET /topics/rss/rss.xml?keyword=<título>&sort_id=2&team_id=0&order=date-desc` (solo 動畫; nunca `31` 季度全集, manga, música ni juegos). El magnet sale de `<enclosure url="magnet:?xt=…">` y el tamaño de `length` o de `File size : …` en MediaInfo. Solo se consulta si Cinemeta declara animación; se descartan rangos (`01-12`, 全集) y se validan alias `中文 / Romaji`, prefijo local `中文名 Romaji - NN`, temporadas `第2季`/`第二季` y episodios `第N集` (con `verified: true` tras comprobarlos). `[CHT]`, `[CHS]`, `简繁`, `BIG5`, `内封` se anotan como **subtítulos en chino** (`[Sub Chinese]`, nunca doblaje); solo `国配`/`中配`/`国语`/`粤配` declaran audio **Chino**.
- **Torrentsome / 토렌트썸** ([torrentsome276.com](https://torrentsome276.com), coreano/multilingüe): `GET /search/index?keywords=<texto>&search_type=0&order=time&page=1`. Su buscador mezcla resultados parciales, así que se filtran localmente categoría (solo cine, drama, película/serie de Netflix, documental y animación; fuera música, cómics, juegos, `19+` y vídeo online), título, año y episodio **antes** de abrir como máximo **4 fichas** `/v/<id>` en el mismo origen HTTPS. La ficha debe traer `magnet:?xt=urn:btih:<40hex>` coherente con `Info Hash`; aporta `<h1 class="text-base">` completo (para títulos recortados con `…`) y `Total Size`. `KORSUB`, `[자막]`, `자체자막` y adjuntos `.smi` se marcan como **subtítulos en coreano** (`[Sub Korean]`); solo `더빙`/`한국어더빙` o las categorías `한국영화`/`한국드라마` declaran audio **Coreano**.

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
- **Rotación de dominios:** si un dominio falla o muestra un desafío anti-bot, se prueba el siguiente espejo y el fallido queda en pausa 10 minutos. Opcionalmente `MEJORTORRENT_BASE_URL`, `DIVXTOTAL_BASE_URL`, `ELITETORRENT_BASE_URL`, `HACKTORRENT_BASE_URL`, `PELISPANDA_BASE_URL`, `PASATEATORRENT_BASE_URL`, `CINECALIDAD_BASE_URL` y `TORRENTELA_BASE_URL` fijan un dominio HTTPS concreto.
- **YourBittorrent, TorrentFunk y Torrentela desde servidor:** si el proyecto se despliega en un datacenter, estos sitios pueden devolver vacío o bloquear la IP; las demás fuentes siguen respondiendo. YourBittorrent y TorrentFunk permiten solicitar la lista blanca de la IP del servidor desde su página de API.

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

`npm test` ejecuta las pruebas unitarias y de extremo a extremo con respuestas simuladas (incluidos bencode/`fileIdx`, AKA de IMDb, MejorTorrent, DivxTotal, validación SSRF, Nyaa, TokyoTosho, Tsukihime, Torznab, Internet Archive, rate limiting/monitorización/auditoría, servicios debrid y la UI `/configure` con jsdom). `node scripts/http-smoke.js` comprueba las rutas HTTP, el manifiesto y que `/configure` no expone proveedores de torrents (los servicios debrid de la cuenta del usuario sí se muestran, con su clave solo dentro del enlace generado). GitHub Actions ejecuta las pruebas unitarias y la comprobación HTTP en Node 18, 20 y 22 (`test.yml`), y el despliegue en Beamup (`beamup-deploy.yml`, sólo con el secreto `BEAMUP_GH_TOKEN`) y su reintento automático cada 30 minutos (`beamup-retry.yml`) cuando la instancia no sirve la versión de `main`. `node scripts/beamup-check.js` reproduce en local las condiciones que exige Beamup antes y después de desplegar.

Los torrents pueden exponer tu dirección IP a otros participantes del enjambre. Si una fuente falla, las demás siguen resolviéndose de forma independiente.

## Novedades de la 0.0.11

- **Versión del manifiesto `0.0.11`** sincronizada entre `addon/config.js`, `package.json` y `package-lock.json`.
- **Ocho addons de Stremio nuevos como fuentes por defecto, sin configurar nada:** Torrentio, TorrentsDB, FreeClaw, Magnetio (perfil 4K/1080p en español), LatinoBox (perfil P2P público de su configurador), TorrentClaw, Meteor (perfil facilitado por el propietario) y Spanish Streams se suman a Peerflix, Comet y MediaFusion: **once addons anidados** indexados por `/stream/tt…`. El registro por defecto queda en **83 fuentes directas (79 adaptadores torrent + 4 abiertas)**, con las **7 webs en español** (MejorTorrent, DivxTotal, EliteTorrent, HackTorrent, PelisPanda, PasateaTorrent y CineCalidad) también activas. Cada addon admite su URL propia con `<PROVEEDOR>_BASE_URL` y se apaga con `off`; sin variables, manda el valor por defecto del código.
- **El aportador UMBRA ya no pierde ningún español:** se revisó el camino completo (fuentes → detección de idioma → título → cupo → ranking → audio real → envío) y se cerraron cinco fugas: la evidencia de idioma de las líneas 🔊/🌐 del título del addon anidado se conserva aunque el `filename` sea genérico; la caché del buscador distingue los idiomas pedidos (la búsqueda de rescate `unknown` ya no recibe la respuesta de la búsqueda en español); los títulos localizados («Duna» por «Dune», «Juego de Tronos» por «Game of Thrones») se aceptan vía los títulos alternativos de IMDb/Wikidata con la misma guarda de año/episodio; con idioma pedido el cupo del buscador sube a 120 y la vía API acota las calidades al motor (2160p/1080p por defecto) para que el 720p no desplace a los 1080p/4K en español; y el audio real de RemuxDB/TorrentClaw se contrasta siempre, también si un candidato ya dice variante y origen — una copia que miente en el nombre se degrada y un release sin idioma declarado puede rescatarse si el audio real dice español. Siguen por diseño: el español genérico sin variante queda como borrador para elegir latino/castellano a mano (UMBRA no lo envía sin variante), y un `unknown` sin confirmación en las bases no se inventa como español.
- **Pruebas:** la suite pasa **1532/1532**, frente a las 1084 pruebas que había al diagnosticar la 0.0.10, con regresiones nuevas para el parser de addons anidados, títulos localizados, cupo/calidades del buscador y el contraste de audio siempre activo. `node scripts/http-smoke.js` y `node scripts/beamup-check.js --offline` también pasan.

## Novedades de la 0.0.10

- **Instalación en Stremio con manifiestos dinámicos:** `addon/manifest.js` mide el JSON en bytes y lo mantiene dentro del límite de **8192 bytes** del `addonCollection` de Stremio. Si Nuvio/TMDb devuelven demasiadas listas u opciones, primero se retiran las opciones opcionales de los filtros y después se omiten catálogos excedentarios; los filtros obligatorios conservan sus opciones y las listas base tienen prioridad. Los manifiestos que ya caben no cambian.
- **Sin caché de una versión degradada:** cuando se compacta el manifiesto se responde con `no-store`. `scripts/beamup-check.js` comprueba el tamaño tanto en local como en vivo, además del linter, para detectar este fallo antes de publicar.
- **Regresión:** `test/manifest-size.test.js` cubre bytes UTF-8, el límite exacto, compactación, último recurso y dos variantes HTTP. El caso grande generaba **120650 bytes** sobre el commit anterior y ahora mide **8118 bytes** sin mutar la caché de Nuvio; el pequeño conserva sus opciones. Tras desplegar, genera un enlace nuevo desde `/configure` y vuelve a añadirlo en Stremio.

## Novedades de la 0.0.9

- **Versión del manifiesto `0.0.9`** sincronizada entre `addon/config.js`, `package.json` y `package-lock.json`.
- **Timeouts que ya no dejan respuestas vacías:** el presupuesto absoluto envuelve toda la ruta y, si el cliente sigue conectado, termina con `504`, JSON `UPSTREAM_TIMEOUT`, `no-store` y `Retry-After`. El evento de auditoría `api.request_timeout` incluye `requestId` y `routeType`, sin tokens ni URLs. La desconexión se detecta por el cierre prematuro de la respuesta, no por el `close` normal de `IncomingMessage`. La regresión usa un servidor HTTP real; antes cuatro de cuatro comprobaciones fallaban y ahora responden de forma consistente.
- **Manifiesto más rápido:** Nuvio y TMDb se consultan en paralelo en vez de sumar sus esperas. En el benchmark hermético de `scripts/benchmark-request-latency.mjs`, con 60 ms simulados por fuente, la mediana bajó de **125,8 ms a 65,4 ms** (aprox. 48 %). Es una comparación local controlada, no una medición de latencia de Beamup.
- **Menos tráfico duplicado:** `addon/cinemeta-meta.js` comparte caché y coalescing entre streams, puntuaciones y buscador web. Con la tarjeta de puntuaciones activa, la prueba pasa de **2 a 1 descarga de Cinemeta** por stream y conserva la tarjeta IMDb y los resultados HLS. OpenPosterDB sigue siendo opt-in y no cambia su contrato.
- **Regresiones:** `test/request-optimizations.test.js` cubre timeout HTTP real, paralelismo del manifiesto, metadatos compartidos y cierre normal de la petición. La suite completa pasó **1079/1079**. Estas pruebas demuestran el mecanismo local de respuesta vacía, no que se haya identificado la causa única de todo 520 público ni disponibilidad sostenida de proveedores externos.

## Novedades de la 0.0.8

- **Versión del manifiesto `0.0.8`** sincronizada entre `addon/config.js`, `package.json` y `package-lock.json`.
- **Configuración de catálogos, TMDb, pósters y claves opcionales** (`addon/catalog-options.js`): elección independiente de IMDb/Cinemeta, Nuvio y TMDb (con clave propia y hasta 12 plataformas por región), más pósters con nota vía **BetterPosters** (sin clave) o **RPDB** (con clave).
- **Motor de puntuaciones multiplataforma estilo WuPlay** (`addon/ratings.js`, `scripts/build-ratings-index.js`, `.github/workflows/update-ratings.yml`): combina IMDb, Rotten Tomatoes, Popcornmeter, Metacritic, Metacritic User, Letterboxd, Trakt, TMDb, FilmAffinity, Roger Ebert, MyAnimeList y MDBList con tarjeta opcional en streams, recurso `meta` opcional, mapa de episodios, búsqueda pública sin clave y clave opcional de MDBList. Las 12 plataformas vienen activas por defecto y la salida de texto en Stremio/Nuvio/WuPlay es neutra sin emojis.
- **Resolución automática en la ficha sin claves del usuario** (`ratings.publicAggregator`): opción opt-in que combina el agregador público de ElfHosted, Cinemeta y búsqueda pública para rellenar IMDb, TMDb, RT, Metacritic y otras fuentes disponibles. No pide credenciales, requiere internet y conserva fallback y póster original; RPDB sigue siendo sólo un proveedor de pósters. Detalles, privacidad y límites en [docs/ratings-aggregator.md](docs/ratings-aggregator.md); cobertura en `test/ratings-aggregator.test.js`.
- **Puntuaciones totalmente locales, sin APIs** (`ratings.offline`): el configurador permite pegar o importar un JSON con notas reales y lo guarda en el enlace personal; el operador también puede definir `RATINGS_LOCAL_FILE` para un archivo mayor. En este modo no se consulta Cinemeta, MDBList, TMDb, Wikidata, Rating Aggregator ni el índice remoto, **tampoco se cargan pósters/badges externos** (OpenPosterDB, BetterPosters, RPDB ni el modo sin clave TVmaze/Wikipedia), y los títulos ausentes no reciben notas inventadas. Formato, escalas, episodios y límites en [docs/ratings-local.md](docs/ratings-local.md); cobertura en `test/ratings-local.test.js`.
- **Estudio de póster y ficha con OpenPosterDB opt-in** (`displayMode: info|poster|both`): Información y Póster son combinables; la configuración nueva empieza en Información y los tokens antiguos conservan su comportamiento. El editor incluye ocho posiciones, estilo/etiqueta/tamaño/forma/fondo, límite de notas, backdrops y preview local o real bajo demanda. Contrato contrastado con **OpenPosterDB 1.4.1 / `5b19cba`**: settings e `isValid` respondieron, pero las sondas anteriores de póster/backdrop devolvieron **HTTP 500 incluso con límite 0**, sin causa suficiente identificada; no se repitieron imágenes en esta pasada documental y el render real sigue sin validar. También se revisaron los [términos públicos](https://openposterdb.com/legal): no garantizan disponibilidad/retención y exigen permiso para redistribución comercial. Esquema, carga directa desde el cliente, privacidad, licencias y fallbacks en [docs/openposterdb.md](docs/openposterdb.md).
- **Rediseño de `/configure`** con 9 accesos de navegación para 11 secciones (`01`–`11`), **`03 · Estudio de póster y ficha`** y **`04 · Puntuaciones por plataforma`** con logos SVG y atajos rápidos (`Todas`, `Esenciales`, `Sin clave`, `Anime`, `Ninguna`), barra de idiomas reorganizada, cuadrícula Debrid de 3 columnas, resumen en directo `3×3` con `Puntuaciones` y traducciones en `es`/`en`/`pt`/`fr`.

## Novedades de la 0.0.7

- **Versión del manifiesto `0.0.7`** sincronizada entre `addon/config.js`, `package.json` y `package-lock.json`.
- **Ko-fi actualizado** a `https://ko-fi.com/magnetar1` en la portada, el configurador, `/donation`, el README y las pruebas que fijaban la URL anterior.
- **Fuente HLS opcional TungTube** (`addon/tungtube.js`, `TUNGTUBE_URL` + `TUNGTUBE_API_KEY`): consulta `GET {base}/api/streams?type=&imdb=[&season=&episode=]`, con `Authorization: Bearer` si hay clave. Sólo acepta URLs HTTPS públicas `.m3u8`/`.mp4`, sanea títulos y `behaviorHints`, deduplica y devuelve hasta 5 resultados como `TungTube · HLS`. **No se rastrea `media.tung.download`**: su `robots.txt` es `Disallow: /`; sin `TUNGTUBE_URL` el proveedor no hace ninguna petición. Detalle y contrato en [el README](#tungtube-fuente-hls-opcional).
- **Pruebas:** `test/tungtube.test.js` cubre validación de la base HTTPS, el contrato de la petición, el saneado de la respuesta, el modo apagado y la integración completa con `getStreams`.

## Novedades de la 0.0.6

- **Versión del manifiesto `0.0.6`** sincronizada entre `addon/config.js`, `package.json` y `package-lock.json`.
- **El despliegue comprueba que la instancia sirve el commit desplegado.** Antes bastaba con que el addon respondiera: si Beamup rechazaba el push al final (registry / sincronización del swarm), la instancia anterior seguía en línea, todo «parecía» correcto y la versión no cambiaba. Ahora `scripts/beamup-live-version.js` compara `/health` (sin caché) con la versión del repositorio y `beamup-check.js --strict` falla si no coinciden; el workflow espera hasta 5 minutos (el borde puede servir el manifiesto anterior por `s-maxage=300`) antes de dar el despliegue por bueno.
- **Reintento automático.** `.github/workflows/beamup-retry.yml` lee la versión en vivo y, si está atrasada respecto a `main`, relanza el despliegue. Se dispara cuando el propio despliegue falla —por `if: failure()` → `gh workflow run beamup-retry.yml` y por el evento `workflow_run`; la `concurrency` deja correr sólo uno—, cada 30 minutos como red de seguridad —los `schedule` se retrasan con carga y la primera pasada programada no llegó a ejecutarse— y a mano. El interruptor `BEAMUP_AUTO_RETRY` se compara con valor por defecto (`(vars.BEAMUP_AUTO_RETRY || '1') != '0'`): con la variable sin definir, `!= '0'` se evalúa como `0 != 0` y el job salía `skipped` siempre. No lanza nada si ya hay un despliegue en curso, si no pudo leer el estado o si ya hubo **4 despliegues fallidos o en curso en la última hora** (un despliegue correcto no gasta presupuesto); así una caída temporal de Beamup deja de exigir que alguien vuelva a pulsar *Run workflow* sin martillear el host. Se desactiva con la variable `BEAMUP_AUTO_RETRY=0`.
- **Menos tiempo perdido en un fallo de infraestructura:** cuando el rechazo llega **después** de construir la imagen (`pre-receive hook declined`, `ENOSPC`, `beamup-sync-swarm`), el workflow ya no repite dos builds completos de ~4 minutos con el mismo resultado; corta el run, lo explica en la anotación y deja la salida del push como artefacto descargable del run durante 7 días.
- **Pruebas:** `test/deploy-retry.test.js` cubre el script de versión (coincide / atrasada / inaccesible) y el contrato de ambos workflows.

## Novedades de la 0.0.5

- **Versión del manifiesto `0.0.5`** sincronizada entre `addon/config.js`, `package.json` y `package-lock.json`; se expone en `/health` y `/api/status`. Stremio refresca el manifiesto instalado sin cambiar el enlace.
- **HSTS en producción:** cuando la petición llega por HTTPS (TLS terminado en el proxy, `x-forwarded-proto: https`) y `NODE_ENV=production`, todas las respuestas —páginas y API— añaden `Strict-Transport-Security: max-age=31536000`. No se envía `includeSubDomains` porque el host público puede compartirse, y la vista previa de desarrollo no fija la política en el navegador de quien revisa cambios.
- **Caché correcta con y sin `gzip`:** toda respuesta JSON con cuerpo declara `Vary: Accept-Encoding`, también la variante sin comprimir. Antes solo lo hacía la comprimida, así que una caché intermedia podía reutilizar una respuesta clara donde el cliente esperaba bytes comprimidos. Un `Vary` previo se conserva y se amplía en lugar de sobrescribirse.
- **`/health` cumple RFC 9110:** el `405` incluye `Allow: GET, HEAD, OPTIONS` y un cuerpo JSON de error, y todas sus respuestas llevan `X-Content-Type-Options: nosniff`.
- **Pruebas:** `test/release-005.test.js` fija los tres comportamientos nuevos (HSTS condicionado a TLS y producción, `Vary` en cuerpo comprimido y sin comprimir, contrato de `/health`) y el servidor real se comprueba sin HSTS en desarrollo.

## Novedades de la 0.0.4

- **Versión del manifiesto `0.0.4`** sincronizada entre `addon/config.js`, `package.json` y `package-lock.json`; se expone en `/health` y `/api/status`.
- **Fuentes anime más selectivas:** no se consultan índices exclusivos de anime cuando los géneros de Cinemeta descartan animación; si la metadata no incluye géneros, se mantiene la búsqueda para no perder releases.
- **Estáticos más resilientes:** las imágenes, el audio y las páginas estáticas se aíslan del limitador de la API y un fallo del almacén de límites no convierte su descarga en un HTTP 500. Las rutas dinámicas conservan su contrato de error.

## Novedades de la 0.0.3

- **Versión del manifiesto `0.0.3`** sincronizada entre `addon/config.js`, `package.json` y `package-lock.json`; se expone en `/health` y `/api/status`.
- **Tipo de resultados configurable en `/configure`:** `both` (torrents + HLS de FanPelis, predeterminado), `torrents` o `hls`. Los tokens anteriores sin `linkMode` mantienen el modo combinado. Los proveedores torrent siguen activos automáticamente; no hay selección individual.

## Novedades de la 0.0.2

**Optimización integral para Beamup (`*.baby-beamup.club`), 70 fuentes directas (66 de torrents + 4 abiertas) y la integración HLS separada de FanPelis, autorizada el 16 de diciembre de 2026.**

- **Versión del manifiesto `0.0.2`** sincronizada en `addon/config.js`, `package.json`, `package-lock.json` y expuesta en vivo en `/health` y `/api/status` (visible en el contador de estado de `/`).
- **Rate limiting real por cliente en Beamup sin configuración manual:** cuando la petición llega a `*.baby-beamup.club` desde la red privada de Docker Swarm/Dokku y no se ha definido `TRUSTED_PROXY_CIDRS`, `inboundClientAddress` confía automáticamente en el salto interno del proxy y extrae la IP real de `X-Forwarded-For` (evitando que todos los usuarios compartan el mismo cupo de 30 peticiones/minuto del proxy).
- **Control de caché del borde (`X-Accel-Expires`) y normalización de dominio:** las respuestas JSON que pasan por `sendJsonPayload` traducen `Cache-Control` a `X-Accel-Expires` (`0` en `no-store`/privadas, `s-maxage` en públicas); `/health` y `/api/status` lo declaran explícitamente. Las respuestas directas con `res.writeHead` no heredan esa traducción y conservan su `Cache-Control`. Se limpian puertos internos (`:80`, `:5000`) en hosts `*.baby-beamup.club`, y `server-status.js` consulta `/api/status` con marca temporal para no heredar instantáneas cacheadas.
- **Cero cortes (`app.json` → `healthchecks`) y keep-alive:** check de arranque sobre `/health` (`"ok":true`) en `app.json`, que es lo que lee Dokku ≥ 0.31 (el archivo `CHECKS` se mantiene solo por compatibilidad), para despliegues sin corte, `keepAliveTimeout = 65 s` / `headersTimeout = 66 s` para que Node no cierre primero una conexión reutilizable por el proxy —el timeout efectivo de Beamup debe comprobarse si aparecen `502`—, cierre limpio de conexiones ociosas en `SIGTERM`, precalentado en segundo plano del manifiesto de Nuvio con reintento rápido ante fallos transitorios y purga prioritaria de entradas caducadas en la caché de streams.
- **CI y verificación de Beamup reforzados:** `scripts/beamup-check.js` añade modo `--offline` (lint local del manifiesto, `.nvmrc`, healthchecks de `app.json` y sincronía de versiones) además de verificar `/health`, `/configure` y el `Content-Type` del logo en vivo; `scripts/beamup-deploy.js` opera con `node:fs` nativo, reintentos ante fallos 5xx de la API de GitHub y limpieza automática de claves `beamup-ci` huérfanas (>24 h).

## Novedades de la 0.0.1

**Identidad nueva y reconstrucción de la imagen.** Magnetar deja de arrastrar la identidad de la etapa anterior:

- **ID de Stremio nuevo:** `app.magnetar.stremio` (antes `org.streamflix.torrents`). Esto es deliberado: Stremio trata un ID distinto como otro addon, así que **el enlace de instalación cambia y hay que reinstalar**. El enlace viejo sigue funcionando sobre la app antigua hasta que la borres en Beamup.
- **Versión del manifiesto 0.0.1** (paquete y `package-lock.json` alineados).
- **Iconos redibujados:** imán con destello en `magnetar-icon.png` (256 px), `magnetar-favicon.png` (48 px) y `magnetar-apple-touch-icon.png` (180 px), más la tarjeta social `magnetar-og.png` (1200×630).
- **Páginas reconstruidas:** las tres páginas usan el mismo favicon, `robots` propio y metadatos Open Graph/Twitter con la tarjeta social nueva, para que el enlace se vea presentable al compartirlo.
- Sigue igual lo que importa: torrents, catálogos, debrid y rate limiting.

## Novedades de la 1.10.0

- **Cambio de nombre: de Torrent Pro a Magnetar.** El addon pasa a llamarse **Magnetar** en Stremio, en la web y en el enlace de instalación: `https://<hash>-magnetar.baby-beamup.club` (projectName `magnetar` en `beamup.json`). El **ID de Stremio se mantiene** (`org.streamflix.torrents`) en esa serie para no invalidar instalaciones existentes. El repositorio y el servicio de logs también pasan a `magnetar`.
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

Pruebas específicas: `node --test test/torrent-requests.test.js test/upstream-transport.test.js test/addon-errors.test.js test/response-cache.test.js test/beamup-http.test.js`. La [auditoría](docs/torrent-provider-audit.md) detalla las peticiones de las 42 fuentes torrent, Torznab opcional y sus límites pendientes.

### Sello de comunidad y apoyo en la web

Cuando un usuario solicita streams en el addon, el primer resultado (`Magnetar`) actúa como sello informativo y enlaza con el servidor oficial de Discord (`https://discord.gg/t9CV2jXRVN`), adaptando su idioma según la región seleccionada. Ko-fi (`https://ko-fi.com/magnetar1`) y la dirección de donación en USDT BEP-20 (Binance Smart Chain/BSC) se ofrecen únicamente en las páginas web; la dirección y el botón para copiar están en `/donation`.

### Música de fondo

Todas las páginas incluyen música de fondo con un control para pausar o silenciar. Reproduce `public/audio/toska.mp3` si existe («Toska» de Molchat Doma, aportada por quien despliega) y, mientras no, una demo instrumental generada. Consulta [la guía de música de fondo](docs/background-music.md) para añadir tu archivo y los detalles de derechos de autor.

### Indexadores opcionales mediante Prowlarr

Para DaMagNet, MagnetDownload, MegaPeer y NewStudio, añade el indexador en Prowlarr y copia su URL Torznab individual (no la portada ni el índice agregado) a la variable correspondiente del servidor; configura la clave de Prowlarr y reinicia Magnetar. Magnetissimo y Torrent Indexer usan la URL Torznab de su propia instancia autoalojada, con su variable de clave correspondiente.

| Indexador | URL | Clave |
|---|---|---|
| DaMagNet | `DAMAGNET_URL` | `DAMAGNET_API_KEY` |
| MagnetDownload | `MAGNETDOWNLOAD_URL` | `MAGNETDOWNLOAD_API_KEY` |
| MegaPeer | `MEGAPEER_URL` | `MEGAPEER_API_KEY` |
| NewStudio (series) | `NEWSTUDIO_URL` | `NEWSTUDIO_API_KEY` |
| Magnetissimo (requiere instancia propia) | `MAGNETISSIMO_URL` | `MAGNETISSIMO_API_KEY` |
| Torrent Indexer / BluDV (requiere instancia propia) | `TORRENT_INDEXER_URL` | `TORRENT_INDEXER_API_KEY` |

Sin URL quedan inactivos. Se aceptan infohash y magnets válidos. Las descargas .torrent se limitan a DaMagNet, MagnetDownload, MegaPeer y NewStudio, con hasta tres por consulta desde el mismo índice Prowlarr (`/N/api` → `/N/download?link=…`), sin seguir redirecciones; Magnetissimo y Torrent Indexer no las descargan. NewStudio solo se consulta para series. Evita incluir los mismos índices en una consulta agregada paralela.

### Kickass.to y Bitmagnet

Kickass usa el clon `.to` como respaldo automático si la búsqueda principal queda vacía o fallan los dos primeros espejos. No requiere configuración. `kickass.ws` ya forma parte de los espejos originales.

Para añadir un índice DHT propio, configura `BITMAGNET_URL` con el endpoint Torznab de tu instancia de Bitmagnet y, si requiere clave, `BITMAGNET_API_KEY`. Reinicia el servidor. Sin URL no se realizan solicitudes a Bitmagnet.
