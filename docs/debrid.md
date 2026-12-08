# Servicios debrid

Torrent Pro puede usar **tu propia cuenta** de un servicio debrid para mejorar
los resultados torrent: marca los torrents que ya están en la caché del
servicio con una insignia `[XX+]` (por ejemplo `[TB+]`) y antepone enlaces
HTTPS directos de los mejores resultados. Es opcional y nunca sustituye a los
streams torrent: si un servicio falla, los torrents se entregan tal cual.

## Activación

En `/configure`, sección «Tu servicio debrid (opcional)»: marca hasta **3
servicios** y pega la clave de cada uno. La configuración se codifica en el
enlace de instalación (`debrid: [{ "s": "torbox", "k": "…" }]`), igual que el
resto de ajustes.

> **Trata el enlace de instalación como una contraseña.** Quien lo tenga
> podrá usar tu cuenta debrid (y su cuota) hasta que cambies la clave en el
> servicio. No lo compartas ni lo publiques. Si sospechas que se filtró,
> regenera la clave en el servicio y vuelve a instalar el addon.

La clave solo se usa en peticiones del servidor al servicio. La mejora
completa tiene un plazo de 15 s en `sources.js` (dentro del plazo compartido
de 30 s de la petición de streams) y cada petición individual a un servicio
tiene además el timeout de transporte de 8 s; todas pasan por el scheduler
por origen (máx. 4 simultáneas por origen, 24 en total). Nunca aparece en
los streams devueltos, ni en `diagnostics`, ni en los logs de auditoría: los
errores de debrid se registran solo con el código de error genérico del
servicio (`diagnostics.debrid.<servicio>.error`).

Los enlaces antiguos sin campo `debrid` siguen funcionando igual, sin
servicios debrid. Un token con un servicio desconocido, duplicado, más de
3 servicios o una clave vacía/mayor de 512 caracteres se rechaza entero: el
servidor no acepta esa configuración. El token completo no puede superar
8192 caracteres, así que claves muy largas hacen enlaces de instalación
muy largos que algunos clientes o proxies pueden rechazar por longitud de
URL.

## Servicios soportados

Doce servicios, en el orden de la página de configuración:

| Servicio | ID | Marca | Credencial | Sonda de caché previa |
| --- | --- | --- | --- | --- |
| Real-Debrid | `realdebrid` | `[RD+]` | Clave API | No (retirada en 2024) |
| AllDebrid | `alldebrid` | `[AD+]` | Clave API | No (retirada) |
| Premiumize | `premiumize` | `[PM+]` | Clave API | Sí (`cache/check`) |
| TorBox | `torbox` | `[TB+]` | Clave API | Sí (`checkcached`) |
| Debrid-Link | `debridlink` | `[DL+]` | Clave API | No (retirada) |
| OffCloud | `offcloud` | `[OC+]` | Clave API | Sí (`cache/info`) |
| EasyDebrid | `easydebrid` | `[ED+]` | Clave API | Sí (`lookupdetails`) |
| Debrider | `debrider` | `[DR+]` | Clave API | Sí (`dlookup`) |
| Torrin | `torrin` | `[TN+]` | Clave API | Sí (`magnets/check`) |
| Put.io | `putio` | `[PU+]` | Token OAuth | No |
| Seedr | `seedr` | `[SR+]` | Correo: contraseña | No |
| PikPak | `pikpak` | `[PP+]` | Usuario: contraseña | No |

Dónde obtener cada credencial: Real-Debrid, en `real-debrid.com/apitoken`;
AllDebrid, en tu cuenta de `alldebrid.com` (claves API); Premiumize, en
`premiumize.me/account`; TorBox, en los ajustes de `torbox.app` (sección
API); Debrid-Link, en la cuenta de `debrid-link.com` (sección API);
OffCloud, en tu cuenta de `offcloud.com`; EasyDebrid, en el panel de
`easydebrid.com` (sección API); Debrider, en los ajustes de `debrider.app`
(sección API); Torrin, en `torrin.app` (claves API); Put.io, el token OAuth
de la API en los ajustes de `put.io`; Seedr, `correo:contraseña` de tu
cuenta de `seedr.cc`; PikPak, `usuario:contraseña` de tu cuenta de PikPak.

Put.io, Seedr y PikPak están marcados como **experimentales** en la página:
su acceso público es OAuth o credenciales de cuenta y la integración se
escribió a partir de la documentación pública y de clientes de referencia
(StremThru), sin una cuenta real para verificarla en vivo. Si uno de ellos
no responde como se espera, simplemente no aparecerá ningún enlace suyo y
los torrents seguirán disponibles.

## Cómo funciona

1. Tras seleccionar los mejores torrents (filtros de calidad/idioma y límite
   del usuario), cada servicio configurado comprueba qué hashes tiene en
   caché, cuando ofrece sonda previa.
2. Para los mejores resultados (máximo **3 por servicio**) se resuelve un
   enlace HTTPS directo. El archivo se elige así: primero el de tamaño
   exacto al candidato; si no hay tamaño exacto, la posición `fileIdx` del
   torrent en la lista de archivos del servicio (ojo: si el servicio lista
   los archivos en otro orden, esa posición puede no corresponder; por eso
   el tamaño exacto manda sobre el índice); si no, el archivo de vídeo más
   grande.
3. Los streams resueltos se anteponen a los torrent, con el nombre del
   servicio y `behaviorHints.filename`/`videoSize` cuando se conocen. Los
   torrent en caché —y los que un servicio sin sonda deja listos al
   instante— llevan su insignia `[XX+]` añadida al título.

### Servicios sin sonda previa

Real-Debrid retiró `/torrents/instantAvailability` (error 37, nov-2024),
AllDebrid retiró `/magnet/instant` y Debrid-Link retiró `/seedbox/cached`.
Para esos (y Put.io, Seedr, PikPak) se sigue la vía optimista habitual de
otros addons: se añade el magnet a tu nube y **solo se usa el enlace si el
servicio lo deja listo al instante** (descargado/cached). Nunca se espera a
que descargue un torrent nuevo ni se bloquea la respuesta: la mejora tiene
un plazo total de 15 s y, si vence, se entregan los torrents sin tocar.

Añadir el magnet a tu nube tiene efectos en tu cuenta: ocupa espacio en tu
nube debrid y puede contar para sus límites (p. ej. los magnets activos de
AllDebrid). En el flujo normal, los servicios con sonda previa (TorBox,
Premiumize, OffCloud, EasyDebrid, Debrider, Torrin) solo añaden los que ya
están en caché —TorBox pide además `add_only_if_cached`—, así que no
consumen cuota de descarga nueva salvo que la caché cambie entre la sonda
y la resolución. Put.io solo resuelve archivos de este torrent (hash
coincidente o tamaño exacto), nunca otro archivo de tu cuenta.

## Límites y notas

- Máximo **3 servicios** por configuración (validado en la página y en el
  servidor) y **3 enlaces resueltos por servicio** por búsqueda.
- La clave de cada servicio se valida en el token: servicio conocido, sin
  duplicados, clave no vacía de hasta 512 caracteres.
- Los enlaces directos caducan según cada servicio (p. ej. TorBox genera
  enlaces CDN válidos unas horas; con `redirect=true` se obtendría uno
  permanente, pero eso obligaría a redirigir al cliente a una URL con la
  clave, y no se hace). En Vercel, además, la respuesta `/stream` puede
  cachearse en el CDN hasta 15 minutos por URL (el token va en la ruta, así
  que la caché es por configuración): un enlace recién generado puede
  servirse desde esa caché, y si caduca antes en el servicio, dejará de
  funcionar hasta que la caché expire o cambies un ajuste.
- Las peticiones al servicio salen desde el servidor: el servicio ve la IP
  del servidor (no la tuya) y registra en tu cuenta qué magnets se añaden
  o resuelven. TorBox recibe la clave también como parámetro `token` en su
  endpoint `requestdl`, solo en la petición servidor→TorBox; el enlace CDN
  devuelto al cliente no la contiene.
- PikPak (experimental) guarda su token de sesión solo en la memoria del
  proceso, indexado por el SHA-256 de la credencial, hasta que caduca; no
  se escribe en disco ni se comparte entre instancias.
- Si el enlace de un servicio deja de funcionar, prueba a regenerar la
  clave en su web y a reinstalar el addon con el nuevo enlace.
- El resto de protecciones se aplican igual: rate limiting de entrada,
  transporte con validación de destinos públicos y límites por origen. El
  transporte rechaza seguir una redirección a otro origen cuando la
  petición lleva credenciales (cabecera `Authorization` o clave en la URL)
  o no es GET/HEAD; las redirecciones del mismo origen conservan las
  cabeceras. Seedr es la excepción deliberada: su descarga responde 302 y
  el código lee la cabecera `Location` sin seguirla, y usa esa URL del CDN
  como enlace del stream.

## Pruebas

`test/debrid.test.js` cubre el catálogo, la validación del token, la
elección de archivo, los flujos completos simulados de TorBox, Premiumize,
Real-Debrid, AllDebrid, Seedr, PikPak y Put.io (incluido que Put.io nunca
resuelve un archivo ajeno a la cuenta), el aislamiento ante fallos y la
integración en `sources()`. Debrid-Link, OffCloud, EasyDebrid, Debrider y
Torrin aún no tienen un flujo simulado dedicado: solo están cubiertos por
el catálogo, la validación de configuración y la degradación ante fallos.
La UI de `/configure` se verifica en `test/config-ui.test.js` (alta de
servicio, codificación en el token, restauración al reabrir y límite de 3).

Pendiente de verificación en vivo con cuentas reales: los doce servicios,
en especial Put.io, Seedr y PikPak (experimentales) y los cambios de API
que publiquen los proveedores (los adaptadores normalizan cada respuesta a
`{ url, filename, size }` y cualquier desviación degrada a «sin enlace» en
silencio, nunca a un error del addon).
