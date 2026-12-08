# Arquitectura y límites de responsabilidad

## Web sin build

- `public/js/app.js`: conecta las rutas y los eventos globales. No contiene plantillas de páginas ni lógica de proveedores.
- `router.js`: crea un contexto por navegación (`view`, `signal`, `isCurrent`, `onCleanup`, `reload`), espera al renderizado y muestra errores recuperables. Cada vista asíncrona comprueba `isCurrent()` después de una espera; al abandonar la ruta se aborta su transporte y se limpian sus recursos. Volver a la misma URL crea una navegación nueva.
- `views/`: inicio, catálogos/búsqueda, plataformas, ficha, biblioteca, proveedores y reproductor. Comparten únicamente utilidades pequeñas en `views/shared.js`; no guardan un nodo DOM global.
- `dialogs.js` y `navigation.js`: preferencias/perfiles y controles de navegación respectivamente. Reciben un callback para actualizar la ruta, evitando importar el punto de entrada.
- `catalog-client.js`: consultas JSON, cancelación, presupuesto de tiempo y caché LRU con caducidad. `api.js` valida/normaliza respuestas y distingue errores, vacíos, resultados parciales y ejemplos.
- `providers.js`: plantillas HTTPS y compatibilidad por película/serie. Un proveedor personalizado puede usar IMDb para películas y TMDb para series. Nunca es un comprobador de disponibilidad.
- `embed-controller.js`: crea y destruye un iframe por intento; retira listeners y temporizadores al cambiar o salir. Solo conoce la navegación del marco, no el estado del vídeo externo.
- `store.js`: conserva los nombres de claves y el aislamiento de perfiles existente; esta reorganización no exige migrar favoritos o preferencias.

## Addon

`addon/index.js` conserva la API pública utilizada por el router HTTP, scripts y pruebas. Los parsers exportados anteriormente siguen disponibles desde esa ruta.

| Módulo | Responsabilidad |
| --- | --- |
| `config.js` | Manifiesto, valores predeterminados y validación de tokens |
| `languages.js` | Detección de etiquetas de audio y nombres de idiomas |
| `sources.js` | Registro de adaptadores y consultas concurrentes con plazos |
| `providers/` | Adaptadores Nyaa, anime, Tsukihime, índices generales, RSS, búsqueda web y Torznab |
| `provider-gates.js` / `request-gate.js` | Caché, coalescing y esperas cancelables/acotadas por proceso |
| `request.js` / `errors.js` | Transporte compartido, límites de concurrencia/cuerpo y plazos propagados |
| `destinations.js` | URLs/redirecciones y DNS validado en el socket; excepción explícita para Torznab de servidor |
| `provider-support.js` / `episodes.js` | Contratos de respuesta, resultados parciales y coincidencia de episodios |
| `stream-results.js` | Filtrar, ordenar, deduplicar, dar formato y reservar resultados en español |
| `http.js` | Rutas HTTP, validación de solicitudes y caché de respuestas |
| `rate-limit.js` | Límite de entrada por categoría (ventana deslizante) en memoria o en Redis REST compartido |
| `audit.js` | Eventos de auditoría JSON por stdout, sin IPs ni tokens en claro |
| `debrid.js` | Adaptadores de servicios debrid de la cuenta del usuario (clave en el token de instalación): sonda de caché `[XX+]` y enlaces HTTPS directos antepuestos, con degradación silenciosa (ver [debrid.md](debrid.md)) |

Las cachés y pausas de proveedores mantienen una única instancia por proceso. No son límites globales ni una caché distribuida. El rate limiting de entrada sí puede ser distribuido si se configura un Redis REST (ver [operations.md](operations.md)); si el almacén falla, degrada al límite local de la instancia y lo audita. Los adaptadores no importan `addon/index.js`, para evitar dependencias circulares.

## Verificación

```sh
npm ci --ignore-scripts
npm test
node scripts/http-smoke.js
```

Las pruebas de regresión web cubren el recorrido buscar → ficha → reproductor, navegación con respuestas tardías, reintento, búsquedas vacías/parciales, entrada manual de episodios, conservación de servidor entre episodios, offline y limpieza del iframe. Usan respuestas controladas: prueban nuestra lógica, no los servicios externos.

Mantener los cambios de estructura separados conceptualmente de cambios en parsers. No añadir fuentes nuevas para resolver un fallo de navegación o de interfaz.

La [auditoría de adaptadores torrent](torrent-provider-audit.md) distingue construcción/fixtures de disponibilidad externa. El backend requiere las dependencias de producción `undici` e `ipaddr.js`; no cambia el frontend sin build.
