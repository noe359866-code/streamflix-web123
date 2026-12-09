# Meta de Ko-fi: webhook y contador estimado

El sitio puede mostrar una estimación de la meta de **50 USD para comprar el VPS**, partiendo de 0 USD al activarla. Ko-fi envía eventos de pago nuevos, no el saldo histórico ni cambios manuales de la meta. El contador **no es una lectura en vivo de Ko-fi**: no detecta reembolsos, eventos no entregados, cambios manuales o cambios de meta. Comprueba y concilia con Ko-fi periódicamente. La barra se oculta si el servicio no está configurado, el almacén falla o se detecta un pago en otra moneda/tipo desconocido.

## Activación

1. Crea una base Redis en Upstash y toma su **REST URL** y **REST token**. Vercel debe poder acceder al servicio; las funciones no conservan archivos ni memoria de forma fiable entre peticiones.
2. En el proyecto de Vercel, añade como variables de entorno de producción `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` y `KOFI_VERIFICATION_TOKEN` (el **Verification Token** mostrado en la configuración de webhooks de Ko-fi). No uses una clave de Zapier como si fuera el token del webhook. No publiques ni pegues estos secretos en el navegador o en el repositorio. También se aceptan `KV_REST_API_URL` y `KV_REST_API_TOKEN` para Redis compatible con la API REST de Upstash.
3. Configura `KOFI_GOAL_ENABLED=1` en producción y despliega. El contador empieza en cero: antes de conectar el webhook confirma en Ko-fi que el importe acumulado de la meta sea realmente 0 USD. La meta y moneda no se sincronizan automáticamente.
4. En Ko-fi, en **Settings → API / Webhooks**, configura la URL pública HTTPS del despliegue: `https://TU-DOMINIO/api/kofi/webhook`. Sustituye `TU-DOMINIO` por tu dominio real. Ko-fi debe enviar las notificaciones a esa URL; las variables de Vercel no configuran Ko-fi por sí mismas.
5. Verifica el estado en `/api/kofi/goal`: con todo configurado responde con `amountCents`, `targetCents` y `estimated`. Sin configuración o con error responde 503; no expone datos personales ni secretos. La web actualiza cada 5 minutos mientras la pestaña está visible; cada instancia cachea la lectura 60 s y el CDN puede guardar el resultado hasta 2 minutos, más posible contenido obsoleto temporalmente.

**Pruebas:** no uses «test payment» de Ko-fi contra producción: Ko-fi puede enviarlo como un pago normal y sumarlo. Usa una base y despliegue de pruebas separados, con token y configuración de Ko-fi de prueba, o las pruebas automatizadas (`node --test test/kofi-goal.test.js`). Confirma en Ko-fi y Redis el resultado antes de habilitar el contador en producción. No registres el cuerpo de peticiones: puede incluir datos de donantes.

## Qué cuenta y cómo se protege

- `Donation`, `Subscription` y `Commission` en USD se suman en centavos; `Shop Order` se ignora, como en la meta de Ko-fi. No se publican nombres, mensajes ni datos personales. Identificadores de mensajes se guardan solo como hash para evitar contar reintentos dos veces.
- Monedas distintas de USD, tipos desconocidos o cantidades inválidas marcan la meta como pendiente de revisión y ocultan la barra, sin inventar conversiones. Ko-fi devuelve 200 solo después de guardar el evento; si Redis falla se responde 503 para permitir sus reintentos.
- El token de verificación se comprueba antes de acceder a Redis. No es una firma criptográfica: quien lo conozca podría enviar eventos falsos. Mantén el token privado y rótalo en Ko-fi y Vercel si se filtra. Aplica además límites/WAF en Vercel.
- La suma y el registro del evento se ejecutan atómicamente en Redis. Las claves `streamflix:kofi:vps:goal` y `streamflix:kofi:vps:events` no caducan. Usa una base separada para pruebas y conserva una copia de seguridad.

## Coste en Upstash: lectura de 1 comando

La meta se lee con `HMGET streamflix:kofi:vps:goal cents review` (**1 comando**). Antes se leía con un `EVAL` que hacía `HSETNX` ×2 + `HMGET`: 4 comandos por lectura, y Upstash factura cada `redis.call` de un script. La lectura ya no escribe nada: si la base es nueva y los campos no existen, se interpretan como cero y el webhook los crea al primer pago real. Para ahorrar todavía más, cada instancia cachea la lectura **60 s** en memoria (una entrada por configuración, sin datos personales) y el webhook invalida esa caché al confirmar un pago. El CDN sirve la respuesta `s-maxage=120`. Con esta combinación, el número de comandos de la meta depende de cuántas instancias lean por minuto, no de cuántos visitantes haya. Para comprobar el consumo real, mira la pestaña de uso de la base en la consola de Upstash o fija un presupuesto mensual en la base (Pay-as-you-go).

Para conciliar una diferencia o una alerta, pausa la entrada de pagos y la entrega de webhooks, compara con Ko-fi y ajusta de forma segura en Redis el campo `cents` del hash `streamflix:kofi:vps:goal` al total real en centavos; cambia `review` a `0` solo tras verificarlo. Conserva el hash de eventos para evitar duplicados y reanuda la entrega; revisa también posibles eventos pendientes o perdidos. No hay una interfaz de administración incluida. Si se cambia la meta, el objetivo fijo y el contador deben revisarse antes de volver a activarlo.

## Página de apoyo

`/donation` presenta la meta y el porcentaje a partir del mismo endpoint estimado. Consulta el estado al abrirla, al volver a la pestaña y cada 5 minutos mientras está visible; con la pestaña oculta no consulta (la caché puede añadir hasta ~2 minutos de retraso). Solo muestra 0 % cuando la API confirma cero; si no está configurada o falla muestra que el progreso no está disponible. No es una sincronización en tiempo real con Ko-fi. La sección de top donadores es informativa y todavía no contiene un ranking: el webhook actual no guarda identidades ni importes por donante. No se pueden reconstruir donantes anteriores a partir del total.

## Sello de apoyo en el addon

Cuando hay resultados de reproducción, el primer resultado es el aviso de Ko-fi y muestra el porcentaje **estimado** si la meta está configurada y disponible. El porcentaje se limita a 100 %. Si falta configuración, Redis falla o hay una alerta de revisión, se conserva el aviso sin porcentaje y no se alteran los resultados de reproducción. Si no hay streams, no se añade el aviso. La lista de streams sigue cacheándose por separado; la respuesta pública con porcentaje puede quedar en la caché del CDN hasta 60 segundos, y cada cliente de Stremio puede aplicar su propia caché. El porcentaje sale de la caché de 60 s de la instancia, así que varias peticiones de stream seguidas no repiten la lectura en Redis. La apariencia y apertura de enlaces externos dependen del cliente.

El texto del sello se traduce según un idioma habitual de la región elegida en el enlace de configuración del addon, usando los datos regionales de `Intl`. Se ofrecen traducciones para varios idiomas y se usa inglés cuando no hay una traducción disponible. Es una aproximación: los países pueden tener varios idiomas y el selector de idioma de la página o los filtros de audio no determinan el idioma del sello. Sin región configurada se usa Nicaragua y español. Para cambiar de región hay que generar e instalar el nuevo enlace; la caché del cliente puede retrasar el cambio.
