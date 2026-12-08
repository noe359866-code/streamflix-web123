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

La clave solo se usa en peticiones del servidor al servicio, con el plazo
general de 15 s para la mejora y el límite de transporte por origen. Nunca
aparece en los streams devueltos, ni en `diagnostics`, ni en los logs de
auditoría: los errores de debrid se registran solo con el código de error
genérico del servicio (`diagnostics.debrid.<servicio>.error`).

## Servicios soportados

Doce servicios, en el orden de la página de configuración:

| Servicio | ID | Credencial | Sonda de caché previa |
| --- | --- | --- | --- |
| Real-Debrid | `realdebrid` | Clave API | No (retirada en 2024) |
| AllDebrid | `alldebrid` | Clave API | No (retirada) |
| Premiumize | `premiumize` | Clave API | Sí (`cache/check`) |
| TorBox | `torbox` | Clave API | Sí (`checkcached`) |
| Debrid-Link | `debridlink` | Clave API | No (retirada) |
| OffCloud | `offcloud` | Clave API | Sí (`cache/info`) |
| EasyDebrid | `easydebrid` | Clave API | Sí (`lookupdetails`) |
| Debrider | `debrider` | Clave API | Sí (`dlookup`) |
| Torrin | `torrin` | Clave API | Sí (`magnets/check`) |
| Put.io | `putio` | Token OAuth | No |
| Seedr | `seedr` | Correo: contraseña | No |
| PikPak | `pikpak` | Usuario: contraseña | No |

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
   enlace HTTPS directo, eligiendo el archivo por tamaño exacto, `fileIdx`
   verificado o, en su defecto, el vídeo más grande.
3. Los streams resueltos se anteponen a los torrent, con el nombre del
   servicio y `behaviorHints.filename`/`videoSize`. Los torrent en caché
   llevan la insignia `[XX+]` añadida al título.

### Servicios sin sonda previa

Real-Debrid retiró `/torrents/instantAvailability` (error 37, nov-2024),
AllDebrid retiró `/magnet/instant` y Debrid-Link retiró `/seedbox/cached`.
Para esos (y Put.io, Seedr, PikPak) se sigue la vía optimista habitual de
otros addons: se añade el magnet a tu nube y **solo se usa el enlace si el
servicio lo deja listo al instante** (descargado/cached). Nunca se espera a
que descargue un torrent nuevo ni se bloquea la respuesta: la mejora tiene
un plazo total de 15 s y, si vence, se entregan los torrents sin tocar.

Añadir el magnet a tu nube tiene efectos en tu cuenta (ocupa espacio en tu
nube debrid y puede contar para sus límites, p. ej. los torrents activos por
hora de TorBox o los magnets activos de AllDebrid). Con sonda previa
(TorBox, Premiumize, OffCloud, EasyDebrid, Debrider, Torrin) solo se añaden
los que ya están en caché.

## Límites y notas

- Máximo **3 servicios** por configuración (validado en la página y en el
  servidor) y **3 enlaces resueltos por servicio** por búsqueda.
- La clave de cada servicio se valida en el token: servicio conocido, sin
  duplicados, clave no vacía de hasta 512 caracteres.
- Los enlaces directos caducan según cada servicio (p. ej. TorBox genera
  enlaces CDN válidos unas horas; con `redirect=true` se obtendría uno
  permanente, pero eso obligaría a redirigir al cliente a una URL con la
  clave, y no se hace).
- Si el enlace de un servicio deja de funcionar, prueba a regenerar la
  clave en su web y a reinstalar el addon con el nuevo enlace.
- El resto de protecciones se aplican igual: rate limiting de entrada,
  transporte con validación de destinos públicos y límites por origen.
  Los servicios debrid no exponen redirects de envío con credenciales:
  las respuestas de redirección cruzada con cabeceras sensibles se
  rechazan en el transporte.

## Pruebas

`test/debrid.test.js` cubre el catálogo, la validación del token, la
elección de archivo, los flujos completos simulados de TorBox, Premiumize,
Real-Debrid, AllDebrid, Seedr y PikPak, el aislamiento ante fallos y la
integración en `sources()`. La UI de `/configure` se verifica en
`test/config-ui.test.js` (alta de servicio, codificación en el token,
restauración al reabrir y límite de 3).

Pendiente de verificación en vivo con cuentas reales: los doce servicios,
en especial Put.io, Seedr y PikPak (experimentales) y los cambios de API
que publiquen los proveedores (los adaptadores normalizan cada respuesta a
`{ url, filename, size }` y cualquier desviación degrada a «sin enlace» en
silencio, nunca a un error del addon).
