# Resolución automática de puntuaciones sin claves del usuario

## Qué hace

La opción **«Resolución automática · sin claves»** del configurador reúne puntuaciones para la **información de la película o serie** (`meta`), sin pedir al usuario claves de TMDb, MDBList, RPDB u otros proveedores. La salida de la ficha depende del modo `displayMode`: en `info` o `both` se enriquece la información; en `poster` no se consulta el agregador ni se añaden ratings. La tarjeta opcional en streams sigue siendo independiente.

No es un modo offline. Requiere internet y utiliza servicios públicos de terceros. «Sin claves» significa que **la persona que genera el enlace no tiene que registrar ni pegar ninguna clave**: el agregador alojado utiliza credenciales compartidas que gestiona su operador.

La opción es opt-in y está apagada por defecto. Los enlaces anteriores no cambian de comportamiento. El modo local descrito en [ratings-local.md](ratings-local.md) tiene prioridad absoluta y no realiza peticiones externas aunque un token manipulado contenga `offline: true` y `publicAggregator: true` a la vez.

## Servicios y fuentes

Se consulta el endpoint público Stremio de **Rating Aggregator | ElfHosted**:

- Servicio: <https://rating-aggregator.elfhosted.com/>
- Manifiesto: <https://rating-aggregator.elfhosted.com/manifest.json>
- Código de referencia: <https://github.com/anmol210202/rating-aggregator->
- Patrón utilizado: `GET https://rating-aggregator.elfhosted.com/stream/{movie|series}/{imdbId}.json`

Magnetar no importa ni ejecuta el código de ese repositorio, no crea cuentas ni recupera credenciales del servicio. Sólo lee su respuesta pública JSON y reconoce líneas con etiquetas y escalas conocidas. Las URLs que pudiera incluir la tarjeta no se reutilizan; los enlaces se generan con hosts permitidos.

La resolución automática combina ese agregador con las fuentes ya existentes:

| Plataforma | Cómo puede obtenerse sin una clave del usuario |
| --- | --- |
| IMDb | Cinemeta; el agregador es respaldo |
| TMDb | Agregador público; también puede venir del índice estático, MDBList o una credencial TMDb ya configurada |
| Rotten Tomatoes / Popcornmeter | Agregador público y, como respaldo, Wikidata + páginas públicas |
| Metacritic | Wikidata + página pública, o el agregador si la incluye |
| Metacritic User | Sólo si la aporta el agregador, MDBList, el índice estático o el JSON local |
| Letterboxd / FilmAffinity | Wikidata + páginas públicas |
| Trakt, MyAnimeList, Roger Ebert y MDBList | Sólo cuando los aporta una fuente primaria, el JSON local o una respuesta compatible del agregador; no se garantizan sin clave |

**RPDB no es una fuente independiente de notas en JSON.** Es un proveedor de imágenes con badges. Por eso se conserva en la sección de pósters y no se inventa una «puntuación RPDB» en la ficha. Rotten Tomatoes sí es una fuente de notas y sí puede aparecer en la información.

En una comprobación puntual del **20 de diciembre de 2026**, el manifiesto y varias tarjetas públicas respondieron sin configuración; las muestras devolvieron TMDb y Rotten Tomatoes. Esto no certifica cobertura permanente ni la presencia de IMDb, Metacritic o cualquier otra plataforma en todos los títulos.

## Prioridad, fallback y límites

1. Fuentes primarias ya configuradas: Cinemeta, índice estático, TMDb propio y MDBList.
2. Rating Aggregator, sólo para rellenar plataformas seleccionadas que falten.
3. Búsqueda pública mediante Wikidata y páginas públicas, también sólo para huecos.

El agregador y el respaldo público se solicitan en paralelo para reducir la espera. Si uno falla, se conservan las notas de los demás. No se inventan valores para títulos o plataformas ausentes y no se modifica el póster por activar esta opción.

Límites aplicados:

- Timeout del agregador: **2,2 s**.
- Respaldo público automático: hasta **1,5 s por etapa** (Wikidata y después páginas).
- Respuesta del agregador: máximo **64 KiB**; hasta 16 streams declarados, 8 procesados, descripciones de 8 KiB y 64 líneas por descripción.
- Caché del agregador: **6 h**; caché de páginas públicas: **24 h**. Comparten un límite de 512 entradas con las demás cachés de ratings y coalescen peticiones idénticas en producción.
- La caché pública distingue la selección de plataformas para no reutilizar una respuesta parcial con otra selección.
- Las rutas conservan sus plazos generales de **3,5 s para streams** y **4,5 s para meta**.

No se ha verificado un SLA ni una cuota pública del agregador. Su disponibilidad, límites y formato pueden cambiar; por eso es opcional y tiene fallback.

## Privacidad

Al abrir un título con esta opción activa, el servidor de Magnetar envía su tipo y ID IMDb a Rating Aggregator y, según las plataformas seleccionadas, a Cinemeta, Wikidata y las páginas públicas correspondientes. Esas peticiones salen desde el servidor, por lo que el proveedor ve la IP del servidor. La URL del agregador no contiene claves, tokens de usuario ni credenciales.

## Instalación y visualización

1. Abrir `/configure` y activar **«Resolución automática · sin claves»**.
2. Elegir las plataformas que deben mostrarse. Las no seleccionadas se descartan aunque el agregador las devuelva.
3. Copiar e instalar el nuevo enlace en Stremio/Nuvio/WuPlay.
4. En clientes que resuelven el primer recurso `meta` disponible, colocar Magnetar **por encima de Cinemeta** para que se utilice la ficha enriquecida. La disponibilidad de chips y su aspecto dependen del cliente.

Las pruebas de `test/ratings-aggregator.test.js` usan respuestas simuladas y comprueban parser, escalas, prioridad de fuentes, filtrado, fallback, caché, timeout, series/episodios, HTTP, UI en ES/EN/PT/FR y aislamiento offline. No sustituyen una prueba en vivo ni garantizan la disponibilidad de terceros.
