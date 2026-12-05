# StreamFlix

Web de streaming en español **sin anuncios** que indexa reproductores embebidos de terceros y permite cambiar de servidor sin salir del reproductor. No aloja ni distribuye archivos: solo construye y muestra iframes de proveedores externos a partir de los IDs de IMDb o TMDb. Los servidores se prueban uno a uno y se descartan los que muestran publicidad o bloquean el embed.

## Características

- Catálogo de películas y series sin clave de API (Cinemeta).
- Buscador combinado de películas y series.
- Fichas con sinopsis, reparto, géneros, tráiler y episodios por temporada.
- Reproductor con selector de servidores **sin anuncios**, recarga y apertura en pestaña nueva.
- Navegación de temporada/episodio con anterior y siguiente.
- Índice de servidores verificados y soporte de IDs IMDb y TMDb.
- Mi lista (favoritos) y configuración persistidas en `localStorage`.
- Servidores personalizados con plantillas `{imdb}`, `{s}` y `{e}`.
- Interfaz oscura responsive, sin dependencias ni build step.

## Servidores verificados (sin anuncios)

Solo se incluyen proveedores que pasaron la prueba del 23 de noviembre de 2026: **sin anuncios ni popups**, **iframe permitido** y **reproductor cargando**.

| Servidor | Idiomas | ID | Notas |
| --- | --- | --- | --- |
| **PlayLatinSRC** | Latino, Castellano, Subtitulado | IMDb | Selector de idioma y servidores (Dropload, Supervideo, Doodstream, Mixdrop). En series abre la lista de episodios |
| **EmbedWave** | Español, Latino, Subtitulado, VO | TMDb | API gratuita sin anuncios inyectados, multi-servidor con cambio en vivo |
| **BingeAPI** | Español, Latino, Subtitulado, VO | IMDb | +100.000 películas y +540.000 episodios, 12 servidores con conmutación automática |
| **VidCore** | Español, Subtitulado, VO | TMDb | Player 4K sin anuncios, subtítulos en 30+ idiomas y audio en español |

### Descartados en la prueba

- **UnLimPlay**: muestra prerroll ("Anuncio 1 de 1") a pesar de anunciar "sin publicidad".
- **Embed69, 2Embed, VidSrc (todos los dominios), Vidlink, Videasy, AutoEmbed, Embed.su**: anuncios, popups o popunders.
- **MultiEmbed Clean**: HTTP 500 en el momento de la prueba.
- **VidSrc.pm**: dominio caído (404).

Los dominios y la disponibilidad cambian con frecuencia; si un servidor deja de cargar, se puede probar otro desde el reproductor.

## Ejecutar

Requiere Node.js 22+.

```bash
npm start
# http://localhost:3000
```

También se puede servir la carpeta `public/` con cualquier servidor estático.

Variables de entorno: `PORT` (por defecto `3000`) y `HOST` (por defecto `0.0.0.0`).

## Estructura

```
public/
  index.html          Shell de la SPA
  css/styles.css      Diseño responsive
  js/api.js           Cliente Cinemeta + catálogo demo sin conexión
  js/providers.js     Índice de servidores y construcción de URLs
  js/store.js         Favoritos, preferencias y servidores personalizados
  js/ui.js            Utilidades de interfaz, toasts y modales
  js/app.js           Router (hash) y vistas
server.js             Servidor estático sin dependencias
```

## Agregar un servidor

Desde **Configuración → Servidores personalizados**:

- Nombre: `Mi servidor`
- URL películas: `https://ejemplo.com/embed/movie/{imdb}`
- URL series: `https://ejemplo.com/embed/tv/{imdb}/{s}/{e}`
- Idiomas: `Latino, Español, Subtitulado`

Las plantillas admiten `{imdb}`, `{s}` (temporada) y `{e}` (episodio). Embed69 usa episodios con dos dígitos; el reproductor los rellena automáticamente si el proveedor lo indica.

## Aviso legal

StreamFlix no aloja, sube ni distribuye contenido. Es un índice de reproductores embebidos de terceros y los enlaces se generan en el navegador del usuario. Verifica la legislación de tu país antes de reproducir contenido protegido por derechos de autor.

## Torrent Pro para Stremio

Torrent Pro entrega **torrents por defecto** y ofrece enlaces directos HLS (.m3u8) y MP4 como opción adicional, desactivada por defecto. Las fuentes de torrents predeterminadas son **Knaben, Black Hole Bay, Torrents-CSV y ApiBay**. También permite activar un endpoint Torznab propio, desactivado por defecto. Se consultan en paralelo; si una falla, las demás pueden seguir respondiendo. Los resultados se normalizan, filtran y deduplican por hash. La disponibilidad y la cobertura varían según el proveedor. Requiere Node.js 22. Ejecuta `npm install` y `npm start` y abre `/configure`. En Render, despliega con `render.yaml` y abre `https://TU-SERVICIO.onrender.com/configure`.

En las variables de entorno del servidor configura `TMDB_API_KEY` para la fuente 1 (VideoApp usa ID de TMDB y se convierte desde IMDb) y `VIMEUS_VIEW_KEY` para la fuente 2. Para Torznab, define `TORZNAB_URL` con la URL base del feed RSS/XML que administras y, si requiere autenticación, `TORZNAB_API_KEY`. La casilla Torznab está desactivada por defecto; su endpoint y clave permanecen en el servidor y nunca se codifican en el enlace de Stremio. No incluyas claves en enlaces ni las compartas en Git. Sin la configuración necesaria, la fuente Torznab no devuelve resultados. Los ajustes de fuentes, idioma y calidad de torrents, formatos de vídeo directo y límite total se guardan en el enlace de instalación. Los filtros de idioma y calidad solo afectan a los torrents; el idioma y la calidad de los vídeos directos son desconocidos. El idioma se infiere de etiquetas del release: español regional, inglés, francés (FR/FRA), portugués genérico o de Portugal (PT/PT-PT), portugués brasileño (PT-BR/Brazilian), alemán (DE/GER), italiano (IT/ITA), japonés (JP/JPN), coreano (KO/KOR), ruso (RU/RUS) y chino (ZH/ZHO), además de alias como Latino/LATAM/ES-LA, Castellano/ES-ES, English/ENG y Mandarin. Se ignoran las etiquetas de subtítulos. Los resultados sin una etiqueta de audio reconocible solo aparecen si se selecciona «Sin etiqueta». No se inspecciona el contenido real del archivo. Reinstala el addon tras cambiar ajustes. Los enlaces antiguos conservan sus fuentes de torrents cuando están disponibles.

El extractor opcional busca enlaces directos en los reproductores y en embeds permitidos, y desempaqueta una variante habitual de JavaScript empaquetado sin ejecutar código remoto. Los proveedores pueden cambiar, proteger sus vídeos, exigir cabeceras o emitir enlaces temporales. Solo se comprueba la forma de las URL: **no se garantiza que reproduzcan ni se verifican idioma o calidad**. Se pasan cabeceras de referencia cuando el cliente Stremio las admite; no hay proxy de medios. Si la extracción falla, no se presenta la página HTML como vídeo. Usa solamente contenido que tengas derecho a reproducir.

`npm test` prueba el extractor y el flujo de configuración con respuestas simuladas; `node scripts/http-smoke.js` comprueba las rutas. GitHub Actions ejecuta ambas pruebas y solo intenta la consulta real si se configuran los secretos `TMDB_API_KEY` o `VIMEUS_VIEW_KEY`. La consulta real no prueba la reproducción en Stremio.

Los torrents pueden exponer tu dirección IP a otros participantes. Si Cinemeta o una fuente de torrents falla, las demás fuentes pueden seguir respondiendo; los enlaces directos se consultan de forma independiente.
